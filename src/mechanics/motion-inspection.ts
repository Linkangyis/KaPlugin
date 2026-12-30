import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { EditorError, type Part, type Project, type Vec2, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partQuaternion, pointInRing, signedArea } from '../core/geometry';
import { spatialTree, visitNearestPairs, type SpatialBox } from '../core/spatial-index';
import { inspectSolidIntersections, inspectSolidPair } from '../manufacturing/solid-inspection';
import { inspectRotatingProfiles, type RotatingProfile2D } from './continuous-rotation';
import {
  prepareIsolatedMechanismRuntime,
  type MechanismPartMotion,
  type MechanismPartPose,
  type PreparedMechanismRuntime,
} from './runtime';

export interface MechanismMotionOptions {
  direction?: 'forward' | 'reverse' | 'both';
  maximumIntervals?: number;
  maximumDepth?: number;
  cancelled?: () => boolean;
  onProgress?: (ratio: number, message: string) => void;
}
export interface MechanismMotionPair {
  partIds: [string, string];
  proof:
    | 'rigid-relative-pose'
    | 'invariant-axial-separation'
    | 'full-cycle-envelope'
    | 'real-pivot-hole'
    | 'real-fixed-hole'
    | 'slider-range-plane'
    | 'tooth-symmetry-interval'
    | 'continuous-interval'
    | 'unresolved';
  guaranteedGapMm: number | null;
  visitedIntervals: number;
  certifiedIntervals: number;
  witness?: { inputAngleRad: number; intersectionAreaMm2?: number; penetrationMm?: number };
  reason?: string;
}
export interface MechanismMotionInspection {
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  model: 'ideal-kinematic-geometry';
  projectId: string;
  revision: number;
  mechanismId: string;
  inputTurnsPerCycle: string;
  directions: ('forward' | 'reverse')[];
  completeCycleCertified: boolean;
  consideredPairCount: number;
  proofs: Record<MechanismMotionPair['proof'], number>;
  checkedPairCount: number;
  visitedIntervals: number;
  certifiedIntervals: number;
  numericUncertaintyMm: number;
  pairs: MechanismMotionPair[];
  affectedPartIds: string[];
  elapsedMs: number;
  reason?: string;
  scope: string;
}
type Profile = { outline: Vec2[]; holes: Vec2[][] };
type Edge = { a: Vec2; b: Vec2; box: SpatialBox };
type Entry = {
  part: Part;
  motion: MechanismPartMotion;
  profile: Profile;
  planar: boolean;
  uncertainty: number;
};
const EPS = 1e-8;
const TAU = 2 * Math.PI;
const vector = (p: Vec3) => new THREE.Vector3(...p);
const scope =
  '对指定机构的完整重复周期做连续真实材料几何证明，包含其它真实板件的设计姿态；同刚体先检查初态再证明相对姿态恒定。轴承/销孔保留真实孔，仅按已解的锚点闭合关系证明。齿面接触没有穿模豁免。此结果不证明力矩、摩擦、胶水/木料强度或自由世界稳定性。';
function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function profileEdges(profile: Profile): Edge[] {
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
function edgeDistance(a: Edge, b: Edge): number {
  const cross = (a: Vec2, b: Vec2, p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (cross(a.a, a.b, b.a) * cross(a.a, a.b, b.b) < 0 && cross(b.a, b.b, a.a) * cross(b.a, b.b, a.b) < 0) {
    return 0;
  }
  return Math.min(
    distanceToSegment(a.a, b.a, b.b),
    distanceToSegment(a.b, b.a, b.b),
    distanceToSegment(b.a, a.a, a.b),
    distanceToSegment(b.b, a.a, a.b),
  );
}
function separation(a: Profile, b: Profile): { gap: number; area: number } {
  let best = Infinity;
  const ea = profileEdges(a);
  const eb = profileEdges(b);
  const ta = spatialTree(ea, (e) => e.box);
  const tb = spatialTree(eb, (e) => e.box);
  visitNearestPairs(
    ta,
    tb,
    (e) => e.box,
    () => best * best,
    (a, b) => {
      best = Math.min(best, edgeDistance(a, b));
    },
  );
  const inMaterial = (p: Vec2, shape: Profile) =>
    pointInRing(p, shape.outline) > 0 && shape.holes.every((h) => pointInRing(p, h) < 0);
  if (best <= EPS || inMaterial(a.outline[0], b) || inMaterial(b.outline[0], a)) {
    const polygons = polygonClipping.intersection([a.outline, ...a.holes], [b.outline, ...b.holes]);
    const area = polygons.reduce(
      (total, polygon) =>
        total +
        polygon.reduce((sum, ring, i) => sum + (i ? -1 : 1) * Math.abs(signedArea(ring as Vec2[])), 0),
      0,
    );
    if (area > 1e-12) {
      return { gap: 0, area };
    }
    if (inMaterial(a.outline[0], b) || inMaterial(b.outline[0], a)) {
      return { gap: 0, area: 0 };
    }
  }
  return { gap: best, area: 0 };
}
function hull(points: Vec2[]): Vec2[] {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const lower: Vec2[] = [];
  const upper: Vec2[] = [];
  for (const p of sorted) {
    while (lower.length > 1 && turn(lower.at(-2)!, lower.at(-1)!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  for (const p of sorted.slice().reverse()) {
    while (upper.length > 1 && turn(upper.at(-2)!, upper.at(-1)!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function basis(normal: THREE.Vector3) {
  const helper = Math.abs(normal.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const x = helper.addScaledVector(normal, -helper.dot(normal)).normalize();
  const y = normal.clone().cross(x).normalize();
  return { normal, x, y, project: (p: THREE.Vector3): Vec2 => [p.dot(x), p.dot(y)] };
}
type Basis = ReturnType<typeof basis>;
function projected(part: Part, coordinates: Basis, pose?: MechanismPartPose): Profile {
  const profile = normalizeProfile(part);
  const quaternion = pose ? new THREE.Quaternion(...pose.quaternion) : partQuaternion(part);
  const position = vector(pose?.position ?? part.position);
  const world = ([x, y]: Vec2, z = 0) =>
    coordinates.project(new THREE.Vector3(x, y, z).applyQuaternion(quaternion).add(position));
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);
  if (normal.clone().cross(coordinates.normal).length() <= 1e-12) {
    return {
      outline: profile.outline.map((p) => world(p)),
      holes: profile.holes.map((h) => h.map((p) => world(p))),
    };
  }
  // A convex projection of both actual faces is a material superset. It may only
  // prove separation; a collision in it must be confirmed against real 3D material.
  return {
    outline: hull(
      profile.outline.flatMap((p) => [-part.thickness / 2, part.thickness / 2].map((z) => world(p, z))),
    ),
    holes: [],
  };
}
function staticMotion(part: Part, coordinates: Basis): MechanismPartMotion {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const axial: [number, number] = [Infinity, -Infinity];
  for (const [x, y] of normalizeProfile(part).outline) {
    for (const z of [-part.thickness / 2, part.thickness / 2]) {
      const p = vector(localToWorld(part, [x, y, z]));
      const n = p.dot(coordinates.normal);
      axial[0] = Math.min(axial[0], n);
      axial[1] = Math.max(axial[1], n);
      p.toArray().forEach((v, i) => {
        min[i] = Math.min(min[i], v);
        max[i] = Math.max(max[i], v);
      });
    }
  }
  return {
    partId: part.id,
    rigidGroupId: `static:${part.id}`,
    kind: 'fixed',
    axisUnit: coordinates.normal.toArray() as Vec3,
    axialRangeMm: axial,
    completeCycleBoundsWorldMm: { min, max },
    maximumPointSpeedMmPerInputRad: 0,
    maximumPointAccelerationMmPerInputRad2: 0,
    maximumPointDeviationFromIdealPlaneMm: 0,
  };
}
function boxGap(a: MechanismPartMotion, b: MechanismPartMotion): number {
  const aa = a.completeCycleBoundsWorldMm;
  const bb = b.completeCycleBoundsWorldMm;
  return Math.max(...aa.min.map((value, i) => Math.max(value - bb.max[i], bb.min[i] - aa.max[i])));
}
function holeGap(part: Entry, point: Vec2, radius: number): number {
  if (!part.planar) {
    return -Infinity;
  }
  let gap = -Infinity;
  for (const hole of part.profile.holes) {
    if (pointInRing(point, hole) > 0) {
      gap = Math.max(
        gap,
        Math.min(...hole.map((a, i) => distanceToSegment(point, a, hole[(i + 1) % hole.length]))) - radius,
      );
    }
  }
  return gap;
}
function outerRadius(part: Entry, point: Vec2): number {
  return Math.max(...part.profile.outline.map((p) => Math.hypot(p[0] - point[0], p[1] - point[1])));
}
function rigidHoleProof(a: Entry, b: Entry, runtime: PreparedMechanismRuntime, coordinates: Basis): number {
  for (const pivot of runtime.describePivots()) {
    if (!(
      (a.motion.rigidGroupId === pivot.rigidGroupAId && b.motion.rigidGroupId === pivot.rigidGroupBId) ||
      (a.motion.rigidGroupId === pivot.rigidGroupBId && b.motion.rigidGroupId === pivot.rigidGroupAId)
    )) {
      continue;
    }
    const point = coordinates.project(vector(pivot.initialWorldMm));
    // Every enclosing disk is centred on the verified common moving pivot. Thus
    // this proof remains valid under arbitrary relative angles of both bodies.
    const gap =
      Math.max(holeGap(a, point, outerRadius(b, point)), holeGap(b, point, outerRadius(a, point))) -
      a.uncertainty -
      b.uncertainty;
    if (gap > EPS) {
      return gap;
    }
  }
  return -Infinity;
}
function sliderPlaneProof(a: Entry, b: Entry, coordinates: Basis): number | null {
  const moving = a.motion.translation ? a : b.motion.translation ? b : null;
  const fixed = moving === a ? b : a;
  if (!moving || fixed.motion.kind !== 'fixed') {
    return null;
  }
  const translation = moving.motion.translation!;
  const direction = coordinates.project(vector(translation.axisUnit));
  const axes: Vec2[] = [[1, 0], [0, 1], direction];
  for (const ring of [moving.profile.outline, fixed.profile.outline]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > 0) {
        axes.push([-(q[1] - p[1]) / l, (q[0] - p[0]) / l]);
      }
    }
  }
  for (const n of axes) {
    const dot = (p: Vec2) => p[0] * n[0] + p[1] * n[1];
    const travel = dot(direction);
    const ends = [translation.minimumMm * travel, translation.maximumMm * travel];
    const aa = moving.profile.outline.map(dot);
    const bb = fixed.profile.outline.map(dot);
    const minA = Math.min(...aa) + Math.min(...ends);
    const maxA = Math.max(...aa) + Math.max(...ends);
    const gap = Math.max(minA - Math.max(...bb), Math.min(...bb) - maxA);
    if (gap - moving.uncertainty - fixed.uncertainty >= -EPS) {
      return Math.max(0, gap - moving.uncertainty - fixed.uncertainty);
    }
  }
  return null;
}
function rotationalProfile(
  entry: Entry,
  coordinates: Basis,
  delta: number,
  outerOnly = false,
): RotatingProfile2D {
  const center = entry.motion.rotation
    ? coordinates.project(vector(entry.motion.rotation.centerWorldMm))
    : ([0, 0] as Vec2);
  const relative = (ring: Vec2[]) => ring.map(([x, y]) => [x - center[0], y - center[1]] as Vec2);
  return {
    id: entry.part.id,
    center,
    initialAngleRad: 0,
    angleDeltaRad: (entry.motion.rotation?.angleRatioToInput ?? 0) * delta,
    outline: relative(entry.profile.outline),
    holes: outerOnly ? [] : entry.profile.holes.map(relative),
  };
}
function verifiedToothSymmetry(entry: Entry, teeth: number, coordinates: Basis): number | null {
  if (
    !entry.motion.rotation ||
    !entry.planar ||
    !Number.isSafeInteger(teeth) ||
    teeth < 3 ||
    entry.profile.outline.length % teeth
  ) {
    return null;
  }
  const center = coordinates.project(vector(entry.motion.rotation.centerWorldMm));
  const ring = entry.profile.outline;
  const step = ring.length / teeth;
  const angle = TAU / teeth;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let maximumDeviation = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + step) % ring.length];
    const x = p[0] - center[0];
    const y = p[1] - center[1];
    maximumDeviation = Math.max(
      maximumDeviation,
      Math.hypot(center[0] + c * x - s * y - q[0], center[1] + s * x + c * y - q[1]),
    );
  }
  return maximumDeviation <= EPS ? maximumDeviation : null;
}

/** Full-repeat, continuous geometric certificate. Budget is explicit geometric
 * subdivision work, never an automatic change to physical solver precision. */
export async function inspectMechanismMotion(
  project: Project,
  mechanismId: string,
  options: MechanismMotionOptions = {},
): Promise<MechanismMotionInspection> {
  const started = performance.now();
  const maximumIntervals = options.maximumIntervals ?? 262144;
  const maximumDepth = options.maximumDepth ?? 40;
  if (
    !Number.isSafeInteger(maximumIntervals) ||
    maximumIntervals < 1 ||
    !Number.isSafeInteger(maximumDepth) ||
    maximumDepth < 1 ||
    maximumDepth > 48 ||
    !['forward', 'reverse', 'both'].includes(options.direction ?? 'both')
  ) {
    throw new EditorError('MECHANISM_MOTION_OPTIONS', '完整运动检查的方向或区间预算无效');
  }
  const report: MechanismMotionInspection = {
    status: 'incomplete',
    model: 'ideal-kinematic-geometry',
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    inputTurnsPerCycle: '',
    directions:
      options.direction === 'forward'
        ? ['forward']
        : options.direction === 'reverse'
          ? ['reverse']
          : ['forward', 'reverse'],
    completeCycleCertified: false,
    consideredPairCount: 0,
    checkedPairCount: 0,
    visitedIntervals: 0,
    certifiedIntervals: 0,
    numericUncertaintyMm: EPS,
    proofs: {
      'rigid-relative-pose': 0,
      'invariant-axial-separation': 0,
      'full-cycle-envelope': 0,
      'real-pivot-hole': 0,
      'real-fixed-hole': 0,
      'slider-range-plane': 0,
      'tooth-symmetry-interval': 0,
      'continuous-interval': 0,
      unresolved: 0,
    },
    pairs: [],
    affectedPartIds: [],
    elapsedMs: 0,
    scope,
  };
  let runtime: PreparedMechanismRuntime | undefined;
  const stop = () => {
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      report.reason = '用户取消完整周期检查';
      return true;
    }
    return false;
  };
  const finish = () => {
    report.elapsedMs = performance.now() - started;
    report.affectedPartIds = [
      ...new Set(
        report.pairs
          .filter((pair) => pair.witness || pair.proof === 'unresolved')
          .flatMap((pair) => pair.partIds),
      ),
    ];
    return report;
  };
  try {
    if (stop()) {
      return finish();
    }
    runtime = await prepareIsolatedMechanismRuntime(project, mechanismId);
    const rest = runtime.reset();
    const motion = runtime.describeMotion();
    report.inputTurnsPerCycle = rest.fullPoseRepeatInputTurns;
    const cycle = Number(rest.fullPoseRepeatInputTurns) * TAU;
    if (!Number.isFinite(cycle) || cycle <= 0) {
      throw new EditorError('MECHANISM_NUMERIC_PERIOD', '完整重复周期超出有限角度范围');
    }
    for (const direction of report.directions) {
      const limits = runtime.certifyAngularLimits(0, direction === 'forward' ? cycle : -cycle);
      if (limits.status !== 'passed') {
        report.reason = limits.reason;
        return finish();
      }
    }
    options.onProgress?.(0, '核验真实板件初态');
    const initial = inspectSolidIntersections(
      project,
      (ratio) => {
        options.onProgress?.(0.1 * ratio, '核验全部真实板件初态');
      },
      { toleranceMm: EPS },
    );
    if (stop()) {
      return finish();
    }
    if (initial.status !== 'passed') {
      report.status = initial.status === 'failed' ? 'failed' : 'incomplete';
      report.reason = '真实板件初态检查未通过，不能以刚体或机构声明豁免';
      for (const pair of initial.pairs) {
        report.pairs.push({
          partIds: [pair.partA, pair.partB],
          proof: 'unresolved',
          guaranteedGapMm: null,
          visitedIntervals: 0,
          certifiedIntervals: 0,
          witness: { inputAngleRad: 0, penetrationMm: pair.penetrationMm },
        });
      }
      return finish();
    }
    const coordinates = basis(vector(motion[0].axisUnit));
    const byId = new Map(motion.map((item) => [item.partId, item]));
    const entries: Entry[] = project.parts.map((part) => {
      const m = byId.get(part.id) ?? staticMotion(part, coordinates);
      const profile = projected(part, coordinates);
      const tilt = new THREE.Vector3(0, 0, 1)
        .applyQuaternion(partQuaternion(part))
        .cross(coordinates.normal)
        .length();
      return {
        part,
        motion: m,
        profile,
        planar: tilt <= 1e-12,
        uncertainty:
          m.maximumPointDeviationFromIdealPlaneMm + (tilt <= 1e-12 ? (part.thickness / 2) * tilt : 0),
      };
    });
    const candidates: [Entry, Entry][] = [];
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        if (entries[i].motion.kind !== 'fixed' || entries[j].motion.kind !== 'fixed') {
          candidates.push([entries[i], entries[j]]);
        }
      }
    }
    report.consideredPairCount = candidates.length;
    const add = (pair: MechanismMotionPair, keep = false) => {
      report.checkedPairCount++;
      report.proofs[pair.proof]++;
      report.visitedIntervals += pair.visitedIntervals;
      report.certifiedIntervals += pair.certifiedIntervals;
      if (keep || pair.proof === 'unresolved') {
        report.pairs.push(pair);
      }
    };
    for (let index = 0; index < candidates.length; index++) {
      if (index % 64 === 0) {
        options.onProgress?.(
          0.1 + (0.9 * index) / candidates.length,
          `完整周期证明 ${index}/${candidates.length}`,
        );
        // Let an asynchronous job receive cancellation without running an idle RAF.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (stop()) {
        return finish();
      }
      const [a, b] = candidates[index];
      const pair: MechanismMotionPair = {
        partIds: [a.part.id, b.part.id],
        proof: 'unresolved',
        guaranteedGapMm: null,
        visitedIntervals: 0,
        certifiedIntervals: 0,
      };
      if (a.motion.rigidGroupId === b.motion.rigidGroupId) {
        pair.proof = 'rigid-relative-pose';
        add(pair);
        continue;
      }
      const axialGap = Math.max(
        a.motion.axialRangeMm[0] - b.motion.axialRangeMm[1],
        b.motion.axialRangeMm[0] - a.motion.axialRangeMm[1],
      );
      if (axialGap >= -EPS) {
        pair.proof = 'invariant-axial-separation';
        pair.guaranteedGapMm = Math.max(0, axialGap);
        add(pair);
        continue;
      }
      const gap = boxGap(a.motion, b.motion);
      if (gap > EPS) {
        pair.proof = 'full-cycle-envelope';
        pair.guaranteedGapMm = gap;
        add(pair);
        continue;
      }
      const pivotGap = rigidHoleProof(a, b, runtime, coordinates);
      if (pivotGap > EPS) {
        pair.proof = 'real-pivot-hole';
        pair.guaranteedGapMm = pivotGap;
        add(pair, true);
        continue;
      }
      let fixedHole = -Infinity;
      for (const [moving, fixed] of [
        [a, b],
        [b, a],
      ]) {
        if (moving.motion.rotation && fixed.motion.kind === 'fixed') {
          const center = coordinates.project(vector(moving.motion.rotation.centerWorldMm));
          fixedHole = Math.max(
            fixedHole,
            holeGap(fixed, center, outerRadius(moving, center)) - moving.uncertainty - fixed.uncertainty,
          );
        }
      }
      if (fixedHole > EPS) {
        pair.proof = 'real-fixed-hole';
        pair.guaranteedGapMm = fixedHole;
        add(pair, true);
        continue;
      }
      const sliderPlane = sliderPlaneProof(a, b, coordinates);
      if (sliderPlane !== null) {
        pair.proof = 'slider-range-plane';
        pair.guaranteedGapMm = sliderPlane;
        add(pair, true);
        continue;
      }
      if (report.visitedIntervals >= maximumIntervals) {
        pair.reason = '完整周期区间预算已用尽';
        add(pair, true);
        report.reason = pair.reason;
        return finish();
      }
      const gearA = project.mechanics!.gears.find((gear) => gear.partId === a.part.id);
      const gearB = project.mechanics!.gears.find((gear) => gear.partId === b.part.id);
      const affine = (e: Entry) => e.planar && (e.motion.kind === 'fixed' || e.motion.kind === 'fixed-axis');
      if (affine(a) && affine(b)) {
        let delta = cycle;
        let outerOnly = false;
        let repetitionError = 0;
        if (gearA && gearB && a.motion.rotation && b.motion.rotation) {
          const sa = verifiedToothSymmetry(a, gearA.parameters.teeth, coordinates);
          const sb = verifiedToothSymmetry(b, gearB.parameters.teeth, coordinates);
          const ka = a.motion.rotation.angleRatioToInput;
          const kb = b.motion.rotation.angleRatioToInput;
          if (
            sa !== null &&
            sb !== null &&
            Math.abs(ka * gearA.parameters.teeth + kb * gearB.parameters.teeth) < 1e-10 &&
            ka !== 0
          ) {
            delta = TAU / Math.abs(ka * gearA.parameters.teeth);
            outerOnly = true;
            const radiusA = outerRadius(a, coordinates.project(vector(a.motion.rotation.centerWorldMm)));
            const radiusB = outerRadius(b, coordinates.project(vector(b.motion.rotation.centerWorldMm)));
            repetitionError =
              sa * Math.ceil(((cycle * Math.abs(ka)) / TAU) * gearA.parameters.teeth) +
              sb * Math.ceil(((cycle * Math.abs(kb)) / TAU) * gearB.parameters.teeth) +
              radiusB * cycle * Math.abs(kb + (ka * gearA.parameters.teeth) / gearB.parameters.teeth) +
              64 *
                Number.EPSILON *
                (radiusA * (1 + Math.abs(cycle * ka)) + radiusB * (1 + Math.abs(cycle * kb)));
          }
        }
        let complete = true;
        for (const direction of report.directions) {
          if (maximumIntervals - report.visitedIntervals - pair.visitedIntervals < 1) {
            pair.reason = '完整周期区间预算已用尽';
            complete = false;
            break;
          }
          const result = inspectRotatingProfiles(
            rotationalProfile(a, coordinates, direction === 'forward' ? delta : -delta, outerOnly),
            rotationalProfile(b, coordinates, direction === 'forward' ? delta : -delta, outerOnly),
            {
              requiredClearanceMm: repetitionError + a.uncertainty + b.uncertainty,
              maxIntervals: maximumIntervals - report.visitedIntervals - pair.visitedIntervals,
              maxDepth: maximumDepth,
              cancelled: options.cancelled,
            },
          );
          pair.visitedIntervals += result.visitedIntervals;
          pair.certifiedIntervals += result.certifiedIntervals;
          if (result.status !== 'passed') {
            // Outer gears are a conservative superset. Do not report a solid
            // collision unless the actual holed material confirms the witness.
            if (result.status === 'failed' && result.witness) {
              const angle = (direction === 'forward' ? delta : -delta) * result.witness.parameter;
              const frame = runtime.sampleAtInputAngle(angle);
              const actual = separation(
                projected(a.part, coordinates, frame.poses.get(a.part.id)),
                projected(b.part, coordinates, frame.poses.get(b.part.id)),
              );
              if (actual.area > 1e-12) {
                pair.witness = { inputAngleRad: angle, intersectionAreaMm2: actual.area };
                report.status = 'failed';
              }
            }
            if (result.status === 'cancelled') {
              report.status = 'cancelled';
            }
            pair.reason = result.reason;
            complete = false;
            break;
          }
          pair.guaranteedGapMm = Math.min(
            pair.guaranteedGapMm ?? Infinity,
            result.guaranteedClearanceMm! - repetitionError - a.uncertainty - b.uncertainty,
          );
        }
        if (complete) {
          pair.proof = outerOnly ? 'tooth-symmetry-interval' : 'continuous-interval';
        }
        add(pair, true);
        if (!complete) {
          report.reason = pair.reason;
          return finish();
        }
      } else {
        let complete = true;
        for (const direction of report.directions) {
          const delta = direction === 'forward' ? cycle : -cycle;
          const pending = [{ lo: 0, hi: 1, depth: 0 }];
          while (pending.length) {
            if (stop()) {
              complete = false;
              break;
            }
            if (report.visitedIntervals + pair.visitedIntervals >= maximumIntervals) {
              pair.reason = '尚未证明全部轨迹区间；区间预算已用尽';
              complete = false;
              break;
            }
            const interval = pending.pop()!;
            const u = (interval.lo + interval.hi) / 2;
            const frame = runtime.sampleAtInputAngle(delta * u);
            const pa = frame.poses.get(a.part.id);
            const pb = frame.poses.get(b.part.id);
            pair.visitedIntervals++;
            const state = separation(projected(a.part, coordinates, pa), projected(b.part, coordinates, pb));
            if (state.area > 1e-12) {
              const real =
                a.planar && b.planar
                  ? true
                  : inspectSolidPair(
                      { ...a.part, ...(pa ? { position: pa.position, rotation: pa.rotation } : {}) },
                      { ...b.part, ...(pb ? { position: pb.position, rotation: pb.rotation } : {}) },
                    ).penetrationMm > EPS;
              if (real) {
                pair.witness = {
                  inputAngleRad: delta * u,
                  intersectionAreaMm2: a.planar && b.planar ? state.area : undefined,
                };
                pair.reason = '完整周期内存在真实材料交叠';
                report.status = 'failed';
                complete = false;
                break;
              }
            }
            const motionBound =
              ((a.motion.maximumPointSpeedMmPerInputRad + b.motion.maximumPointSpeedMmPerInputRad) *
                cycle *
                (interval.hi - interval.lo)) /
                2 +
              EPS +
              a.uncertainty +
              b.uncertainty;
            if (state.gap > motionBound) {
              pair.certifiedIntervals++;
              pair.guaranteedGapMm = Math.min(pair.guaranteedGapMm ?? Infinity, state.gap - motionBound);
              continue;
            }
            if (interval.depth >= maximumDepth) {
              pair.reason = '未决的零间隙或接触区间无法证明分离';
              complete = false;
              break;
            }
            pending.push(
              { lo: u, hi: interval.hi, depth: interval.depth + 1 },
              { lo: interval.lo, hi: u, depth: interval.depth + 1 },
            );
          }
          if (!complete) {
            break;
          }
        }
        if (complete) {
          pair.proof = 'continuous-interval';
        }
        add(pair, true);
        if (!complete) {
          report.reason ??= pair.reason;
          return finish();
        }
      }
      options.onProgress?.(
        0.1 + (0.9 * (index + 1)) / candidates.length,
        `完整周期证明 ${index + 1}/${candidates.length}`,
      );
    }
    if (stop()) {
      return finish();
    }
    report.status = 'passed';
    report.completeCycleCertified = true;
    options.onProgress?.(1, '完整重复周期真实材料几何已证明');
    if (stop()) {
      report.completeCycleCertified = false;
    }
    return finish();
  } catch (error) {
    report.status = 'incomplete';
    report.completeCycleCertified = false;
    report.reason = (error as Error).message;
    return finish();
  } finally {
    runtime?.dispose();
  }
}
