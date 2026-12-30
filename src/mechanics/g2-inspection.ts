import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { localToWorld, normalizeProfile, partQuaternion, pointInRing, signedArea } from '../core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import { spatialTree, visitNearestPairs, type SpatialBox } from '../core/spatial-index';
import { inspectSolidIntersections, inspectSolidPair } from '../manufacturing/solid-inspection';
import {
  prepareIsolatedG2Runtime,
  type G2PartMotion,
  type G2PivotMotion,
  type PreparedG2Runtime,
} from './g2-runtime';
import type { MechanismPartPose } from './runtime';
import {
  inspectRotatingProfiles,
  type RotationInspection,
  type RotationInspectionOptions,
  type RotatingProfile2D,
} from './continuous-rotation';
import {
  sampleInternalGearPair,
  sampleStandardPlanetary,
  type CompiledInternalGearPair,
  type CompiledStandardPlanetary,
  type G2ExactRatio,
  type G2PlanarFrame,
} from './g2-kinematics';

export interface G2GearMaterialBinding {
  gearId: string;
  part: Part;
  type: 'external' | 'internal';
}
export interface G2GearSetInspection {
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  completeGearCycleCertified: boolean;
  scope: string;
  coordinateProof: 'one-common-rigid-carrier-coordinate-change';
  fullRepeatInputTurns: string;
  checkedPairs: number;
  visitedIntervals: number;
  pairs: (RotationInspection & {
    inputAngleRad?: number;
    toothRepeatInputAngleRad: number;
    symmetryUncertaintyMm: number;
  })[];
  reason?: string;
}
type Fraction = { n: bigint; d: bigint };
const TAU = 2 * Math.PI;
const EPS = 1e-8;
const abs = (v: bigint) => (v < 0n ? -v : v);
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a || 1n;
}
function ratio(p: G2ExactRatio): Fraction {
  return { n: BigInt(p.numerator), d: BigInt(p.denominator) };
}
function difference(a: G2ExactRatio, b: G2ExactRatio): Fraction {
  const x = ratio(a);
  const y = ratio(b);
  const n = x.n * y.d - y.n * x.d;
  const d = x.d * y.d;
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const value = (a: Fraction) => Number(a.n) / Number(a.d);
function toothRepeat(a: Fraction, za: number, b: Fraction, zb: number): number {
  const d = (a.d / gcd(a.d, b.d)) * b.d;
  const na = a.n * BigInt(za) * (d / a.d);
  const nb = b.n * BigInt(zb) * (d / b.d);
  if (!na && !nb) {
    return 0;
  }
  return (TAU * Number(d)) / Number(gcd(na, nb));
}
function symmetry(points: Vec2[], teeth: number): number | null {
  if (points.length % teeth) {
    return null;
  }
  const step = (points.length / teeth) * (signedArea(points) > 0 ? 1 : -1);
  const c = Math.cos(TAU / teeth);
  const s = Math.sin(TAU / teeth);
  let error = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + step + points.length) % points.length];
    error = Math.max(error, Math.hypot(c * p[0] - s * p[1] - q[0], s * p[0] + c * p[1] - q[1]));
  }
  return error <= EPS ? error : null;
}
function commonProfile(binding: G2GearMaterialBinding, frame: G2PlanarFrame) {
  const part = binding.part;
  const q = partQuaternion(part);
  const normal = new THREE.Vector3(...frame.axisUnit);
  const x = new THREE.Vector3(...frame.zeroDirectionUnit);
  const y = normal.clone().cross(x);
  const origin = new THREE.Vector3(...frame.centerWorldMm);
  const tilt = new THREE.Vector3(0, 0, 1).applyQuaternion(q).cross(normal).length();
  if (tilt > 1e-12) {
    throw new Error('真实齿轮板面不平行于共同载体轴，不能作二维材料证明');
  }
  if (
    !Array.isArray(part.position) ||
    part.position.length !== 3 ||
    !Array.isArray(part.rotation) ||
    part.rotation.length !== 3 ||
    ![...part.position, ...part.rotation, part.thickness].every(Number.isFinite) ||
    part.thickness <= 0
  ) {
    throw new Error('真实板件位姿/厚度无效');
  }
  const p = new THREE.Vector3(...part.position).sub(origin);
  const center: Vec2 = [p.dot(x), p.dot(y)];
  const profile = normalizeProfile(part);
  const project = (ring: Vec2[]) =>
    ring.map(([a, b]): Vec2 => {
      const v = new THREE.Vector3(a, b, 0).applyQuaternion(q);
      return [v.dot(x), v.dot(y)];
    });
  const outline = project(profile.outline);
  const holes = profile.holes.map(project);
  const z = p.dot(normal);
  return {
    outline,
    holes,
    center,
    zmin: z - part.thickness / 2,
    zmax: z + part.thickness / 2,
    projectionUncertainty: (tilt * part.thickness) / 2,
    radius: outline.reduce((r, p) => Math.max(r, Math.hypot(...p)), 0),
  };
}

/** Gear-only material certificate in a rigorous moving coordinate frame. All
 * materials receive the SAME inverse carrier rotation; distances/intersections
 * are unchanged. Willis still supplies orbit/absolute-spin motion; no planet is
 * reinterpreted as a physically fixed-axis rotor. Other world Parts MUST receive
 * independent full-world-cycle checks in the project inspection path. */
export function inspectG2GearSetMaterial(
  compiled: CompiledStandardPlanetary | CompiledInternalGearPair,
  bindings: readonly G2GearMaterialBinding[],
  options: RotationInspectionOptions & { direction?: 'forward' | 'reverse' | 'both' } = {},
): G2GearSetInspection {
  const report: G2GearSetInspection = {
    status: 'incomplete',
    completeGearCycleCertified: false,
    coordinateProof: 'one-common-rigid-carrier-coordinate-change',
    fullRepeatInputTurns: compiled.fullPoseRepeatInputTurns,
    checkedPairs: 0,
    visitedIntervals: 0,
    pairs: [],
    scope:
      '仅真实齿轮板件的完整材料周期证明：共同逆载体刚变换严格保留距离，独立逐点齿周期与累计误差界；外轮轴孔填满为保守材料超集，真实内齿孔保留。未证明其余机架/载体板/销轴全世界运动、轴副构造、受载或生产通过。',
  };
  try {
    const memberIds =
      compiled.kind === 'standard-coaxial-planetary'
        ? [compiled.sun.id, compiled.ring.id, ...compiled.planets.map((p) => p.id)]
        : [compiled.pinion.id, compiled.ring.id];
    if (
      bindings.length !== memberIds.length ||
      new Set(bindings.map((b) => b.gearId)).size !== bindings.length ||
      new Set(bindings.map((b) => b.part.id)).size !== bindings.length ||
      memberIds.some((id) => !bindings.some((b) => b.gearId === id))
    ) {
      throw new Error('齿轮证书必须覆盖每个真实独立板件且ID映射唯一');
    }
    const zero =
      compiled.kind === 'standard-coaxial-planetary'
        ? sampleStandardPlanetary(compiled, 0)
        : sampleInternalGearPair(compiled, 0);
    const lookup = new Map(bindings.map((binding) => [binding.gearId, binding]));
    const zeroRatio: G2ExactRatio = { numerator: '0', denominator: '1' };
    const carrier =
      compiled.kind === 'standard-coaxial-planetary' ? compiled.ratiosToInput.carrier : zeroRatio;
    const profiles = memberIds.map((id) => {
      const binding = lookup.get(id)!;
      const internal = id === compiled.ring.id;
      if (binding.type !== (internal ? 'internal' : 'external')) {
        throw new Error('真实内外齿轮映射类型矛盾');
      }
      const teeth =
        compiled.kind === 'standard-coaxial-planetary'
          ? id === compiled.sun.id
            ? compiled.sun.teeth
            : internal
              ? compiled.ring.teeth
              : compiled.planet.teeth
          : internal
            ? compiled.ring.teeth
            : compiled.pinion.teeth;
      const absolute =
        compiled.kind === 'standard-coaxial-planetary'
          ? id === compiled.sun.id
            ? compiled.ratiosToInput.sun
            : internal
              ? compiled.ratiosToInput.ring
              : compiled.ratiosToInput.planetAbsolute
          : internal
            ? compiled.ratiosToInput.ring
            : compiled.ratiosToInput.pinion;
      const expected =
        compiled.kind === 'standard-coaxial-planetary'
          ? id === compiled.sun.id || internal
            ? compiled.frame.centerWorldMm
            : (zero as ReturnType<typeof sampleStandardPlanetary>).planets.find((p) => p.id === id)!
                .centerWorldMm
          : internal
            ? compiled.frame.centerWorldMm
            : (zero as ReturnType<typeof sampleInternalGearPair>).pinionCenterWorldMm;
      const raw = commonProfile(binding, compiled.frame);
      const position = new THREE.Vector3(...binding.part.position);
      const expectedPosition = new THREE.Vector3(...expected);
      const n = new THREE.Vector3(...compiled.frame.axisUnit);
      if (position.sub(expectedPosition).cross(n).length() > EPS) {
        throw new Error('真实齿轮中心不在Willis/内啮合定义的实际载体孔中心线上');
      }
      const outlineError = symmetry(raw.outline, teeth);
      const holeError = internal ? (raw.holes.length === 1 ? symmetry(raw.holes[0], teeth) : null) : 0;
      if (outlineError === null || holeError === null) {
        throw new Error('实际外廓/内齿孔尚无逐点齿重复证明，不能缩短完整周期');
      }
      const relative = difference(absolute, carrier);
      const radius = raw.radius;
      return { binding, teeth, relative, absolute, raw, symmetryError: outlineError + holeError, radius };
    });
    const directions =
      options.direction === 'forward' ? [1] : options.direction === 'reverse' ? [-1] : [1, -1];
    const fullAngle = compiled.fullPoseRepeatInputAngleRad;
    const maximumIntervals = options.maxIntervals ?? 262144;
    for (let i = 0; i < profiles.length; i++) {
      for (let j = i + 1; j < profiles.length; j++) {
        if (options.cancelled?.()) {
          report.status = 'cancelled';
          report.reason = '用户取消真实齿轮完整区间证明';
          return report;
        }
        const a = profiles[i];
        const b = profiles[j];
        if (Math.max(a.raw.zmin - b.raw.zmax, b.raw.zmin - a.raw.zmax) >= -EPS) {
          report.checkedPairs++;
          continue;
        }
        const interval = toothRepeat(a.relative, a.teeth, b.relative, b.teeth);
        const coveredAngle = Math.min(interval || fullAngle, fullAngle);
        if (!Number.isFinite(coveredAngle) || coveredAngle <= 0) {
          throw new Error('齿周期超过有限可证明角度范围');
        }
        const roundoff =
          64 *
          Number.EPSILON *
          fullAngle *
          (a.radius * (Math.abs(value(ratio(a.absolute))) + Math.abs(value(ratio(carrier)))) +
            b.radius * (Math.abs(value(ratio(b.absolute))) + Math.abs(value(ratio(carrier)))));
        const aToothSteps = Math.ceil((fullAngle * Math.abs(value(a.relative)) * a.teeth) / TAU);
        const bToothSteps = Math.ceil((fullAngle * Math.abs(value(b.relative)) * b.teeth) / TAU);
        const uncertainty =
          aToothSteps * a.symmetryError +
          bToothSteps * b.symmetryError +
          a.raw.projectionUncertainty +
          b.raw.projectionUncertainty +
          roundoff;
        const shape = (p: typeof a, sign: number): RotatingProfile2D => ({
          id: p.binding.part.id,
          outline: p.raw.outline,
          holes: p.binding.type === 'external' ? [] : p.raw.holes,
          center: p.raw.center,
          initialAngleRad: 0,
          angleDeltaRad: sign * value(p.relative) * coveredAngle,
        });
        for (const sign of directions) {
          const remaining = maximumIntervals - report.visitedIntervals;
          if (remaining < 1) {
            report.reason = '齿轮完整材料区间预算已用尽，不能视为通过';
            return report;
          }
          const certificate = inspectRotatingProfiles(shape(a, sign), shape(b, sign), {
            ...options,
            requiredClearanceMm: (options.requiredClearanceMm ?? 0) + uncertainty,
            maxIntervals: remaining,
          });
          report.visitedIntervals += certificate.visitedIntervals;
          const pair = {
            ...certificate,
            toothRepeatInputAngleRad: coveredAngle,
            symmetryUncertaintyMm: uncertainty,
            ...(certificate.witness
              ? { inputAngleRad: sign * coveredAngle * certificate.witness.parameter }
              : {}),
          };
          report.pairs.push(pair);
          if (certificate.status !== 'passed') {
            // Bores are filled only for a positive proof. A failed conservative
            // superset must be independently checked with actual holes before
            // this gear-only helper can report true material failure.
            if (certificate.status === 'failed') {
              const actualBudget = maximumIntervals - report.visitedIntervals;
              if (actualBudget < 1) {
                report.status = 'incomplete';
                report.reason = '保守材料超集未通过，预算不足以确认真实材料碰撞';
                return report;
              }
              const actualA = { ...shape(a, sign), holes: a.raw.holes };
              const actualB = { ...shape(b, sign), holes: b.raw.holes };
              const actual = inspectRotatingProfiles(actualA, actualB, {
                ...options,
                maxIntervals: actualBudget,
                requiredClearanceMm: options.requiredClearanceMm ?? 0,
              });
              report.visitedIntervals += actual.visitedIntervals;
              report.status =
                actual.status === 'failed'
                  ? 'failed'
                  : actual.status === 'cancelled'
                    ? 'cancelled'
                    : 'incomplete';
              if (actual.status === 'failed' && actual.witness) {
                pair.witness = actual.witness;
                pair.inputAngleRad = sign * coveredAngle * actual.witness.parameter;
              }
              pair.status = report.status;
              pair.reason = actual.reason ?? '填孔材料超集未通过；真实材料未取得完整证书';
            } else {
              report.status = certificate.status;
            }
            report.reason = pair.reason;
            return report;
          }
        }
        report.checkedPairs++;
      }
    }
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      report.reason = '用户取消真实齿轮完整区间证明';
      return report;
    }
    report.status = 'passed';
    report.completeGearCycleCertified = true;
    return report;
  } catch (error) {
    report.status = 'incomplete';
    report.completeGearCycleCertified = false;
    report.reason = (error as Error).message;
    return report;
  }
}

export interface G2ProjectInspectionOptions {
  maximumIntervals?: number;
  maximumDepth?: number;
  cancelled?: () => boolean;
  onProgress?: (ratio: number, message: string) => void;
  /** Internal typed provider; MCP/JSON schemas never accept executable callbacks. */
  runtimeProvider?: (project: Project, mechanismId: string) => Promise<PreparedG2Runtime>;
}
export interface G2WorldPair {
  partIds: [string, string];
  proof:
    | 'same-rigid-body'
    | 'axial-envelope'
    | 'whole-envelope'
    | 'actual-pivot-hole'
    | 'slider-stop-plane'
    | 'gear-relative-frame'
    | 'verified-affine-mesh-cycle'
    | 'convex-cam-contact'
    | 'continuous-world-interval'
    | 'unresolved';
  intervals: number;
  guaranteedGapMm: number | null;
  inputAngleRad?: number;
  intersectionAreaMm2?: number;
  reason?: string;
}
export interface G2ProjectInspection {
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  completeCycleCertified: boolean;
  completeWorkingRangeCertified: boolean;
  inputRangeRad: [number, number] | null;
  repeatInputTurns: string | null;
  completeDriveCycleCertified: boolean;
  driveCycleInputTurns: string | null;
  checkedPairs: number;
  consideredPairs: number;
  visitedIntervals: number;
  proofs: Record<G2WorldPair['proof'], number>;
  pairs: G2WorldPair[];
  gearMaterial?: G2GearSetInspection;
  affectedPartIds: string[];
  elapsedMs: number;
  reason?: string;
  scope: string;
}
type WorldProfile = { outline: Vec2[]; holes: Vec2[][]; projectionUncertaintyMm: number };
type Segment = { a: Vec2; b: Vec2; box: SpatialBox };
const v3 = (p: Vec3) => new THREE.Vector3(...p);
function worldBasis(n: Vec3) {
  const normal = v3(n);
  const helper = Math.abs(normal.x) < 0.8 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const x = helper.addScaledVector(normal, -helper.dot(normal)).normalize();
  const y = normal.clone().cross(x);
  return { normal, x, y, project: (p: THREE.Vector3): Vec2 => [p.dot(x), p.dot(y)] };
}
type WorldBasis = ReturnType<typeof worldBasis>;
function hull(points: Vec2[]): Vec2[] {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const a: Vec2[] = [];
  const b: Vec2[] = [];
  const turn = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (const p of sorted) {
    while (a.length > 1 && turn(a.at(-2)!, a.at(-1)!, p) <= 0) {
      a.pop();
    }
    a.push(p);
  }
  for (const p of sorted.slice().reverse()) {
    while (b.length > 1 && turn(b.at(-2)!, b.at(-1)!, p) <= 0) {
      b.pop();
    }
    b.push(p);
  }
  return a.slice(0, -1).concat(b.slice(0, -1));
}
function worldProfile(part: Part, basis: WorldBasis, pose?: MechanismPartPose): WorldProfile {
  const profile = normalizeProfile(part);
  const q = pose ? new THREE.Quaternion(...pose.quaternion) : partQuaternion(part);
  const origin = v3(pose?.position ?? part.position);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const project = ([x, y]: Vec2, z = 0) =>
    basis.project(new THREE.Vector3(x, y, z).applyQuaternion(q).add(origin));
  const tilt = normal.cross(basis.normal).length();
  if (tilt <= 1e-12) {
    return {
      outline: profile.outline.map((p) => project(p)),
      holes: profile.holes.map((h) => h.map((p) => project(p))),
      projectionUncertaintyMm: (tilt * part.thickness) / 2,
    };
  }
  return {
    outline: hull(
      profile.outline.flatMap((p) => [-part.thickness / 2, part.thickness / 2].map((z) => project(p, z))),
    ),
    holes: [],
    projectionUncertaintyMm: 0,
  };
}
function segmentDistance(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function distance(a: WorldProfile, b: WorldProfile) {
  const edges = (shape: WorldProfile): Segment[] =>
    [shape.outline, ...shape.holes].flatMap((ring) =>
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
  const aa = edges(a);
  const bb = edges(b);
  const ta = spatialTree(aa, (e) => e.box);
  const tb = spatialTree(bb, (e) => e.box);
  let nearest = Infinity;
  const turn = (a: Vec2, b: Vec2, p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  visitNearestPairs(
    ta,
    tb,
    (e) => e.box,
    () => nearest * nearest,
    (a, b) => {
      if (turn(a.a, a.b, b.a) * turn(a.a, a.b, b.b) < 0 && turn(b.a, b.b, a.a) * turn(b.a, b.b, a.b) < 0) {
        nearest = 0;
      } else {
        nearest = Math.min(
          nearest,
          segmentDistance(a.a, b.a, b.b),
          segmentDistance(a.b, b.a, b.b),
          segmentDistance(b.a, a.a, a.b),
          segmentDistance(b.b, a.a, a.b),
        );
      }
    },
  );
  const material = (p: Vec2, s: WorldProfile) =>
    pointInRing(p, s.outline) > 0 && s.holes.every((h) => pointInRing(p, h) < 0);
  const contained = material(a.outline[0], b) || material(b.outline[0], a);
  if (nearest <= EPS || contained) {
    const polygons = polygonClipping.intersection([a.outline, ...a.holes], [b.outline, ...b.holes]);
    const area = polygons.reduce(
      (sum, polygon) =>
        sum + polygon.reduce((n, ring, i) => n + (i ? -1 : 1) * Math.abs(signedArea(ring as Vec2[])), 0),
      0,
    );
    if (area > 1e-12 || contained) {
      return { gap: 0, area };
    }
  }
  return { gap: nearest, area: 0 };
}
function staticMotion(part: Part, basis: WorldBasis): G2PartMotion {
  if (
    !Array.isArray(part.position) ||
    part.position.length !== 3 ||
    !Array.isArray(part.rotation) ||
    part.rotation.length !== 3 ||
    ![...part.position, ...part.rotation, part.thickness].every(Number.isFinite) ||
    part.thickness <= 0
  ) {
    throw new Error('工程含无效真实板件位姿/厚度');
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const z: [number, number] = [Infinity, -Infinity];
  for (const [x, y] of normalizeProfile(part).outline) {
    for (const h of [-part.thickness / 2, part.thickness / 2]) {
      const p = v3(localToWorld(part, [x, y, h]));
      p.toArray().forEach((n, i) => {
        min[i] = Math.min(min[i], n);
        max[i] = Math.max(max[i], n);
      });
      z[0] = Math.min(z[0], p.dot(basis.normal));
      z[1] = Math.max(z[1], p.dot(basis.normal));
    }
  }
  return {
    partId: part.id,
    rigidGroupId: `other-static:${part.id}`,
    kind: 'fixed',
    axisUnit: basis.normal.toArray() as Vec3,
    axialRangeMm: z,
    completeCycleBoundsWorldMm: { min, max },
    maximumPointSpeedMmPerInputRad: 0,
    maximumPointAccelerationMmPerInputRad2: 0,
    maximumPointDeviationFromIdealPlaneMm: 0,
  };
}
function pivotGap(
  a: { part: Part; motion: G2PartMotion; profile: WorldProfile },
  b: typeof a,
  pivots: readonly G2PivotMotion[],
  basis: WorldBasis,
): number {
  for (const pivot of pivots) {
    if (
      (pivot.rigidGroupAId === a.motion.rigidGroupId && pivot.rigidGroupBId === b.motion.rigidGroupId) ||
      (pivot.rigidGroupAId === b.motion.rigidGroupId && pivot.rigidGroupBId === a.motion.rigidGroupId)
    ) {
      const point = basis.project(v3(pivot.initialWorldMm));
      for (const [support, journal] of [
        [a, b],
        [b, a],
      ]) {
        if (
          new THREE.Vector3(0, 0, 1)
            .applyQuaternion(partQuaternion(support.part))
            .cross(basis.normal)
            .length() > 1e-12
        ) {
          continue;
        }
        const radius = journal.profile.outline.reduce(
          (r, p) => Math.max(r, Math.hypot(p[0] - point[0], p[1] - point[1])),
          0,
        );
        for (const hole of support.profile.holes) {
          if (pointInRing(point, hole) > 0) {
            const gap =
              hole.reduce(
                (r, p, i) => Math.min(r, segmentDistance(point, p, hole[(i + 1) % hole.length])),
                Infinity,
              ) -
              radius -
              support.profile.projectionUncertaintyMm -
              journal.profile.projectionUncertaintyMm;
            if (gap > EPS) {
              return gap;
            }
          }
        }
      }
    }
  }
  return -Infinity;
}
function sliderPlane(
  a: { motion: G2PartMotion; profile: WorldProfile },
  b: typeof a,
  basis: WorldBasis,
): number | null {
  const moving = a.motion.translation ? a : b.motion.translation ? b : null;
  const fixed = moving === a ? b : a;
  if (!moving || fixed.motion.kind !== 'fixed') {
    return null;
  }
  const travel = basis.project(v3(moving.motion.translation!.axisUnit));
  const axes: Vec2[] = [[1, 0], [0, 1], travel];
  for (const ring of [moving.profile.outline, fixed.profile.outline]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length) {
        axes.push([-(q[1] - p[1]) / length, (q[0] - p[0]) / length]);
      }
    }
  }
  for (const n of axes) {
    const dot = (p: Vec2) => p[0] * n[0] + p[1] * n[1];
    const shift = dot(travel);
    const offsets = [
      shift * moving.motion.translation!.minimumMm,
      shift * moving.motion.translation!.maximumMm,
    ];
    const range = (points: Vec2[]) =>
      points.reduce(
        ([lo, hi], point) => [Math.min(lo, dot(point)), Math.max(hi, dot(point))],
        [Infinity, -Infinity],
      );
    const aa = range(moving.profile.outline);
    const bb = range(fixed.profile.outline);
    const gap =
      Math.max(aa[0] + Math.min(...offsets) - bb[1], bb[0] - aa[1] - Math.max(...offsets)) -
      moving.profile.projectionUncertaintyMm -
      fixed.profile.projectionUncertaintyMm;
    if (gap >= -EPS) {
      return Math.max(0, gap);
    }
  }
  return null;
}

/** Whole actual project: gear-only proofs are just one group of pair proofs.
 * Every other moving Part is checked in WORLD coordinates through an analytic
 * full envelope or a boundary-distance-minus-point-displacement interval bound.
 * A rack certifies its entire bounded working range; it is never called cyclic. */
export async function inspectG2Mechanism(
  project: Project,
  mechanismId: string,
  options: G2ProjectInspectionOptions = {},
): Promise<G2ProjectInspection> {
  const started = performance.now();
  const report: G2ProjectInspection = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    completeCycleCertified: false,
    completeWorkingRangeCertified: false,
    completeDriveCycleCertified: false,
    inputRangeRad: null,
    repeatInputTurns: null,
    driveCycleInputTurns: null,
    checkedPairs: 0,
    consideredPairs: 0,
    visitedIntervals: 0,
    pairs: [],
    affectedPartIds: [],
    elapsedMs: 0,
    proofs: {
      'same-rigid-body': 0,
      'axial-envelope': 0,
      'whole-envelope': 0,
      'actual-pivot-hole': 0,
      'slider-stop-plane': 0,
      'gear-relative-frame': 0,
      'verified-affine-mesh-cycle': 0,
      'convex-cam-contact': 0,
      'continuous-world-interval': 0,
      unresolved: 0,
    },
    scope:
      '真实G2工程完整周期或有限工作范围的材料几何；板件/胶面/孔轴/挡圈/sourceSHA先验。共同载体变换只证明齿轮材料，其余真实world板件独立全区间检查。机架按声明设计姿态保持，不证明自由机架、受载摩擦或材料强度/生产放行。',
  };
  const finish = () => {
    report.elapsedMs = performance.now() - started;
    const gearAffected =
      report.gearMaterial?.pairs.filter((pair) => pair.status !== 'passed').flatMap((pair) => pair.partIds) ??
      [];
    report.affectedPartIds = [
      ...new Set([
        ...gearAffected,
        ...report.pairs
          .filter((pair) => pair.proof === 'unresolved' || pair.inputAngleRad !== undefined)
          .flatMap((pair) => pair.partIds),
      ]),
    ];
    return report;
  };
  let runtime: Awaited<ReturnType<typeof prepareIsolatedG2Runtime>> | undefined;
  try {
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      return finish();
    }
    const budget = options.maximumIntervals ?? 262144;
    const depth = options.maximumDepth ?? 40;
    if (
      !Number.isSafeInteger(budget) ||
      budget < 1 ||
      !Number.isSafeInteger(depth) ||
      depth < 1 ||
      depth > 48
    ) {
      throw new Error('完整G2检查的区间预算/深度无效');
    }
    runtime = await (options.runtimeProvider ?? prepareIsolatedG2Runtime)(project, mechanismId);
    const zero = runtime.reset();
    const descriptors = runtime.describeMotion();
    const basis = worldBasis(descriptors[0].axisUnit);
    const lookup = new Map(descriptors.map((m) => [m.partId, m]));
    report.repeatInputTurns = zero.fullPoseRepeatInputTurns;
    const angle = zero.fullPoseRepeatInputTurns ? Number(zero.fullPoseRepeatInputTurns) * TAU : null;
    report.driveCycleInputTurns = zero.driveCycleInputTurns ?? null;
    const driveAngle = zero.driveCycleInputTurns ? Number(zero.driveCycleInputTurns) * TAU : null;
    const ranges: [number, number][] =
      angle || driveAngle
        ? [
            [0, angle ?? driveAngle!],
            [0, -(angle ?? driveAngle!)],
          ]
        : zero.inputWorkingRangeRad
          ? [zero.inputWorkingRangeRad]
          : [];
    if (!ranges.length) {
      throw new Error('没有完整重复周期、明确驱动周期或真实有限工作范围');
    }
    report.inputRangeRad =
      angle || driveAngle ? [-(angle ?? driveAngle!), angle ?? driveAngle!] : [...ranges[0]];
    for (const range of ranges) {
      const limits = runtime.certifyAngularLimits(...range);
      if (limits.status !== 'passed') {
        report.reason = limits.reason;
        return finish();
      }
    }
    const initial = inspectSolidIntersections(
      project,
      (ratio) => options.onProgress?.(0.1 * ratio, 'G2全部真实板件初态'),
      { toleranceMm: EPS },
    );
    if (initial.status !== 'passed') {
      report.status = initial.status === 'failed' ? 'failed' : 'incomplete';
      report.reason = '完整工程真实材料初态没有通过';
      report.pairs.push(
        ...initial.pairs.map((p) => ({
          partIds: [p.partA, p.partB] as [string, string],
          proof: 'unresolved' as const,
          intervals: 0,
          guaranteedGapMm: null,
          inputAngleRad: 0,
          reason: '真实材料初态交叠',
        })),
      );
      return finish();
    }
    const gearIds = new Set<string>();
    if (
      runtime.definition.kind === 'fixed-centre-internal-pair' ||
      runtime.definition.kind === 'standard-coaxial-planetary'
    ) {
      const def = runtime.definition;
      const ids =
        def.kind === 'standard-coaxial-planetary'
          ? [def.sun.id, def.ring.id, ...def.planets.map((p) => p.id)]
          : [def.pinion.id, def.ring.id];
      const bindings: G2GearMaterialBinding[] = ids.map((id) => {
        const internal = project.mechanics!.g2!.internalGears.find((g) => g.id === id);
        const external = project.mechanics!.gears.find((g) => g.id === id);
        const partId = (internal ?? external)!.partId;
        gearIds.add(partId);
        return {
          gearId: id,
          part: project.parts.find((p) => p.id === partId)!,
          type: internal ? 'internal' : 'external',
        };
      });
      report.gearMaterial = inspectG2GearSetMaterial(def, bindings, {
        maxIntervals: budget,
        maxDepth: depth,
        cancelled: options.cancelled,
      });
      report.visitedIntervals += report.gearMaterial.visitedIntervals;
      if (report.gearMaterial.status !== 'passed') {
        report.status = report.gearMaterial.status;
        report.reason = report.gearMaterial.reason;
        return finish();
      }
    }
    const entries = project.parts.map((part) => ({
      part,
      motion: lookup.get(part.id) ?? staticMotion(part, basis),
      profile: worldProfile(part, basis),
    }));
    const candidates: [(typeof entries)[number], (typeof entries)[number]][] = [];
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        if (entries[i].motion.kind !== 'fixed' || entries[j].motion.kind !== 'fixed') {
          candidates.push([entries[i], entries[j]]);
        }
      }
    }
    report.consideredPairs = candidates.length;
    const add = (pair: G2WorldPair, keep = false) => {
      report.checkedPairs++;
      report.proofs[pair.proof]++;
      report.visitedIntervals += pair.intervals;
      if (keep) {
        report.pairs.push(pair);
      }
    };
    for (let i = 0; i < candidates.length; i++) {
      if (i % 32 === 0) {
        options.onProgress?.(
          0.1 + (0.9 * i) / candidates.length,
          `G2独立世界材料对 ${i}/${candidates.length}`,
        );
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      if (options.cancelled?.()) {
        report.status = 'cancelled';
        return finish();
      }
      const [a, b] = candidates[i];
      const pair: G2WorldPair = {
        partIds: [a.part.id, b.part.id],
        proof: 'unresolved',
        intervals: 0,
        guaranteedGapMm: null,
      };
      if (a.motion.rigidGroupId === b.motion.rigidGroupId) {
        pair.proof = 'same-rigid-body';
        add(pair);
        continue;
      }
      const axial = Math.max(
        a.motion.axialRangeMm[0] - b.motion.axialRangeMm[1],
        b.motion.axialRangeMm[0] - a.motion.axialRangeMm[1],
      );
      if (axial >= -EPS) {
        pair.proof = 'axial-envelope';
        pair.guaranteedGapMm = Math.max(0, axial);
        add(pair);
        continue;
      }
      const aa = a.motion.completeCycleBoundsWorldMm;
      const bb = b.motion.completeCycleBoundsWorldMm;
      const gap = Math.max(...aa.min.map((v, i) => Math.max(v - bb.max[i], bb.min[i] - aa.max[i])));
      if (gap > EPS) {
        pair.proof = 'whole-envelope';
        pair.guaranteedGapMm = gap;
        add(pair);
        continue;
      }
      if (
        gearIds.has(a.part.id) &&
        gearIds.has(b.part.id) &&
        report.gearMaterial?.completeGearCycleCertified
      ) {
        pair.proof = 'gear-relative-frame';
        add(pair);
        continue;
      }
      const verifiedMesh = runtime
        .describeVerifiedGearPairs?.()
        .find((mesh) => mesh.partIds.includes(a.part.id) && mesh.partIds.includes(b.part.id));
      if (verifiedMesh) {
        pair.proof = 'verified-affine-mesh-cycle';
        pair.guaranteedGapMm = verifiedMesh.guaranteedClearanceMm;
        add(pair, true);
        continue;
      }
      if (
        runtime
          .describePrescribedContacts()
          .some(
            (contact) =>
              (contact.camPartId === a.part.id && contact.rollerPartIds.includes(b.part.id)) ||
              (contact.camPartId === b.part.id && contact.rollerPartIds.includes(a.part.id)),
          )
      ) {
        pair.proof = 'convex-cam-contact';
        pair.guaranteedGapMm = 0;
        add(pair, true);
        continue;
      }
      const pivot = pivotGap(a, b, runtime.describePivots(), basis);
      if (pivot > EPS) {
        pair.proof = 'actual-pivot-hole';
        pair.guaranteedGapMm = pivot;
        add(pair, true);
        continue;
      }
      const plane = sliderPlane(a, b, basis);
      if (plane !== null) {
        pair.proof = 'slider-stop-plane';
        pair.guaranteedGapMm = plane;
        add(pair, true);
        continue;
      }
      let complete = true;
      for (const [from, to] of ranges) {
        const span = to - from;
        const pending = [{ lo: 0, hi: 1, depth: 0 }];
        while (pending.length) {
          if (options.cancelled?.()) {
            report.status = 'cancelled';
            complete = false;
            break;
          }
          if (report.visitedIntervals + pair.intervals >= budget) {
            pair.reason = '完整world轨迹区间预算用尽，不能视为通过';
            complete = false;
            break;
          }
          const interval = pending.pop()!;
          const u = (interval.lo + interval.hi) / 2;
          const theta = from + span * u;
          const sample = runtime.sampleAtInputAngle(theta, 0);
          const ap = sample.poses.get(a.part.id);
          const bp = sample.poses.get(b.part.id);
          pair.intervals++;
          const profileA = worldProfile(a.part, basis, ap);
          const profileB = worldProfile(b.part, basis, bp);
          const state = distance(profileA, profileB);
          if (state.area > 1e-12) {
            const planar = [a, b].every(
              (entry) =>
                new THREE.Vector3(0, 0, 1)
                  .applyQuaternion(partQuaternion(entry.part))
                  .cross(basis.normal)
                  .length() <= 1e-12,
            );
            if (
              planar ||
              inspectSolidPair(
                { ...a.part, ...(ap ? { position: ap.position, rotation: ap.rotation } : {}) },
                { ...b.part, ...(bp ? { position: bp.position, rotation: bp.rotation } : {}) },
              ).penetrationMm > EPS
            ) {
              report.status = 'failed';
              pair.inputAngleRad = theta;
              pair.intersectionAreaMm2 = planar ? state.area : undefined;
              pair.reason = '真实world材料在完整运动区间交叠';
              complete = false;
              break;
            }
          }
          const bound =
            ((a.motion.maximumPointSpeedMmPerInputRad + b.motion.maximumPointSpeedMmPerInputRad) *
              Math.abs(span) *
              (interval.hi - interval.lo)) /
              2 +
            profileA.projectionUncertaintyMm +
            profileB.projectionUncertaintyMm +
            a.motion.maximumPointDeviationFromIdealPlaneMm +
            b.motion.maximumPointDeviationFromIdealPlaneMm +
            EPS;
          if (state.gap > bound) {
            pair.guaranteedGapMm = Math.min(pair.guaranteedGapMm ?? Infinity, state.gap - bound);
            continue;
          }
          if (interval.depth >= depth) {
            pair.reason = '真实零间隙/非平面未决区间没有连续分离证据';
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
        pair.proof = 'continuous-world-interval';
      }
      add(pair, true);
      if (!complete) {
        report.reason ??= pair.reason;
        return finish();
      }
    }
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      return finish();
    }
    report.status = 'passed';
    report.completeCycleCertified = angle !== null;
    report.completeDriveCycleCertified = driveAngle !== null;
    report.completeWorkingRangeCertified = true;
    options.onProgress?.(1, 'G2完整实际材料运动范围已证明');
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      report.completeCycleCertified =
        report.completeWorkingRangeCertified =
        report.completeDriveCycleCertified =
          false;
    }
    return finish();
  } catch (error) {
    if (error instanceof TypeError) {
      throw error;
    }
    report.status = 'incomplete';
    report.completeCycleCertified =
      report.completeWorkingRangeCertified =
      report.completeDriveCycleCertified =
        false;
    report.reason = (error as Error).message;
    return finish();
  } finally {
    runtime?.dispose();
  }
}
