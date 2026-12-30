import { findLink, linkDiagnostics, verifyLink } from '../projection/links';
import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import {
  localToWorld,
  normalizeProfile,
  partQuaternion,
  pointInRing,
  signedArea,
  worldToLocal,
} from '../core/geometry';
import type { Diagnostic, Joint, Part, Project, Vec2, Vec3 } from '../core/types';
import { inspectSolidPair } from './solid-inspection';

/** All dimensions are nominal millimetres. Editing visibility/locking never excludes a physical part. */
export interface ConnectionInspection {
  validJoints: string[];
  invalidJoints: string[];
  connectedComponents: string[][];
  unconnectedPartIds: string[];
  diagnostics: Diagnostic[];
}

const GEOM = 1e-5;
const SURFACE = 0.02;
const GLUE_GAP = 0.2;
const ANGLE_COS = Math.cos(Math.PI / 180);
type Polygon = polygonClipping.Polygon;
// Rigid transforms produce sub-nanometre noise on coincident edges. Quantize only planar predicates,
// far below the 0.001 mm penetration threshold; otherwise polygon-clipping can reject touching edges.
const planar = (p: Vec2): Vec2 => [Math.round(p[0] * 1e8) / 1e8, Math.round(p[1] * 1e8) / 1e8];
const polygonOf = (p: Part): Polygon => {
  const n = normalizeProfile(p);
  return [n.outline, ...n.holes].map((r) => r.map(planar));
};
const area = (polygons: polygonClipping.MultiPolygon) =>
  polygons.reduce(
    (sum, p) =>
      sum +
      Math.abs(signedArea(p[0] as Vec2[])) -
      p.slice(1).reduce((n, r) => n + Math.abs(signedArea(r as Vec2[])), 0),
    0,
  );
const missingArea = (p: Part, ring: Vec2[]) => area(polygonClipping.difference([ring], polygonOf(p)));
const occupiedArea = (p: Part, ring: Vec2[]) => area(polygonClipping.intersection([ring], polygonOf(p)));
const vector = (p: Part, v: Vec3) => new THREE.Vector3(...v).applyQuaternion(partQuaternion(p));
const solid2 = (p: Part, xy: Vec2) =>
  pointInRing(xy, p.outline) >= 0 && !p.holes.some((h) => pointInRing(xy, h) > 0);
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function segmentDistance(p: Vec2, a: Vec2, b: Vec2) {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y)));
  return Math.hypot(p[0] - a[0] - x * t, p[1] - a[1] - y * t);
}
function strip(
  center: Vec2,
  along: Vec2,
  across: Vec2,
  start: number,
  end: number,
  lo: number,
  hi: number,
): Vec2[] {
  return [
    [start, lo],
    [end, lo],
    [end, hi],
    [start, hi],
  ].map(([t, w]) =>
    planar([center[0] + along[0] * t + across[0] * w, center[1] + along[1] * t + across[1] * w]),
  );
}

interface SurfacePatch {
  normal: THREE.Vector3;
  origin: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
  rings: Vec3[][];
}
function inContactPatch(point: Vec2, polygons: polygonClipping.MultiPolygon): boolean {
  return polygons.some((rings) => {
    if (
      pointInRing(point, rings[0] as Vec2[]) >= 0 &&
      !rings.slice(1).some((r) => pointInRing(point, r as Vec2[]) > 0)
    ) {
      return true;
    }
    // Permit the same small anchor-on-surface tolerance used by anchorSurfaces, not adhesive gap.
    return rings.some((ring) =>
      ring.some((p, i) => segmentDistance(point, p as Vec2, ring[(i + 1) % ring.length] as Vec2) <= SURFACE),
    );
  });
}
/** Only surface patches actually containing the anchor are candidates; holes and solid interiors are excluded. */
function anchorSurfaces(part: Part, anchor: Vec3): SurfacePatch[] {
  const normalized = normalizeProfile(part);
  const patches: SurfacePatch[] = [];
  const xy: Vec2 = [anchor[0], anchor[1]];
  const add = (normal: Vec3, u: Vec3, v: Vec3, rings: Vec3[][]) =>
    patches.push({
      normal: vector(part, normal),
      origin: new THREE.Vector3(...localToWorld(part, rings[0][0])),
      u: vector(part, u),
      v: vector(part, v),
      rings: rings.map((r) => r.map((p) => localToWorld(part, p))),
    });
  if (solid2(part, xy)) {
    for (const sign of [-1, 1]) {
      if (Math.abs(anchor[2] - (sign * part.thickness) / 2) <= SURFACE) {
        add(
          [0, 0, sign],
          [1, 0, 0],
          [0, 1, 0],
          [normalized.outline, ...normalized.holes].map((r) =>
            r.map(([x, y]) => [x, y, (sign * part.thickness) / 2]),
          ),
        );
      }
    }
  }
  if (Math.abs(anchor[2]) <= part.thickness / 2 + SURFACE) {
    for (const ring of [normalized.outline, ...normalized.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if (segmentDistance(xy, a, b) > SURFACE) {
          continue;
        }
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = (b[0] - a[0]) / length;
        const ty = (b[1] - a[1]) / length;
        add(
          [ty, -tx, 0],
          [tx, ty, 0],
          [0, 0, 1],
          [
            [
              [a[0], a[1], -part.thickness / 2],
              [b[0], b[1], -part.thickness / 2],
              [b[0], b[1], part.thickness / 2],
              [a[0], a[1], part.thickness / 2],
            ],
          ],
        );
      }
    }
  }
  return patches;
}
/** Shared by production and gravity rigid groups; anchors must describe opposing actual material surfaces. */
export function inspectGlueSurfaceProblem(a: Part, b: Part, joint: Joint): string | undefined {
  const wa = localToWorld(a, joint.anchorA);
  const wb = localToWorld(b, joint.anchorB);
  const gap = distance(wa, wb);
  if (gap > GLUE_GAP + GEOM) {
    return `胶接锚点相距 ${gap.toFixed(3)} mm，超过 ${GLUE_GAP} mm；移动到实际接触面，增大插接间隙不能跨空胶接。`;
  }
  const surfacesA = anchorSurfaces(a, joint.anchorA);
  const surfacesB = anchorSurfaces(b, joint.anchorB);
  if (!surfacesA.length || !surfacesB.length) {
    return `${!surfacesA.length ? a.code : b.code} 的胶接锚点未落在真实材料表面（可能在孔内、实体内部或边界外）；请重设到相接的面或板边。`;
  }
  for (const sa of surfacesA) {
    for (const sb of surfacesB) {
      if (sa.normal.dot(sb.normal) > -ANGLE_COS) {
        continue;
      }
      const project = (p: Vec3): Vec2 => {
        const d = new THREE.Vector3(...p).sub(sa.origin);
        return planar([d.dot(sa.u), d.dot(sa.v)]);
      };
      if (
        sb.rings[0].some(
          (p) => Math.abs(new THREE.Vector3(...p).sub(sa.origin).dot(sa.normal)) > GLUE_GAP + SURFACE,
        )
      ) {
        continue;
      }
      const intersection = polygonClipping.intersection(
        sa.rings.map((r) => r.map(project)),
        sb.rings.map((r) => r.map(project)),
      );
      // A remote contact patch must not validate anchors situated over a local void. Both corresponding
      // anchors must project onto actual overlapping material, not merely belong to the same two parts.
      if (
        area(intersection) > 0.01 &&
        inContactPatch(project(wa), intersection) &&
        inContactPatch(project(wb), intersection)
      ) {
        return;
      }
    }
  }
  return '胶接锚点附近没有相对且有面积重叠的材料表面；点接触、同向重叠面或斜交穿插不能当作胶接，请补胶片或调整接触面。';
}

/** Exact line/ring intersections locate the first material after an air point, including concave slots. */
function rayHits(part: Part, center: Vec2, direction: Vec2): number[] {
  const hits = [0];
  for (const ring of [part.outline, ...part.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const den = direction[0] * ey - direction[1] * ex;
      if (Math.abs(den) < 1e-10) {
        continue;
      }
      const ax = a[0] - center[0];
      const ay = a[1] - center[1];
      const t = (ax * ey - ay * ex) / den;
      const u = (ax * direction[1] - ay * direction[0]) / den;
      if (t >= -GEOM && u >= -GEOM && u <= 1 + GEOM) {
        hits.push(Math.max(0, t));
      }
    }
  }
  hits.sort((a, b) => a - b);
  return hits;
}
function firstMaterial(part: Part, center: Vec2, direction: Vec2): number {
  const hits = rayHits(part, center, direction);
  for (let i = 0; i < hits.length - 1; i++) {
    if (hits[i + 1] - hits[i] < GEOM) {
      continue;
    }
    const t = (hits[i] + hits[i + 1]) / 2;
    if (solid2(part, [center[0] + direction[0] * t, center[1] + direction[1] * t])) {
      return hits[i];
    }
  }
  return Infinity;
}
function firstOutside(part: Part, center: Vec2, direction: Vec2): number {
  if (!solid2(part, center)) {
    return 0;
  }
  const hits = rayHits(part, center, direction);
  for (let i = 0; i < hits.length - 1; i++) {
    if (hits[i + 1] - hits[i] < GEOM) {
      continue;
    }
    const t = (hits[i] + hits[i + 1]) / 2;
    if (!solid2(part, [center[0] + direction[0] * t, center[1] + direction[1] * t])) {
      return hits[i];
    }
  }
  return hits.at(-1)!;
}
function insertionProblem(a: Part, b: Part, joint: Joint): string | undefined {
  const tab = joint.tab;
  if (!tab) {
    return '缺少插舌宽度、深度和方向，只有连接记录不能证明可装配；请使用“插舌与开槽”生成真实插舌和槽孔。';
  }
  if (
    !Number.isFinite(tab.width) ||
    !Number.isFinite(tab.depth) ||
    tab.width <= 0 ||
    tab.depth <= 0 ||
    Math.hypot(...tab.direction) < 1e-8
  ) {
    return '插舌尺寸或方向无效，请重新生成真实插接。';
  }
  const dir = new THREE.Vector2(...tab.direction).normalize();
  const d: Vec2 = [dir.x, dir.y];
  const w: Vec2 = [-dir.y, dir.x];
  const c: Vec2 = [joint.anchorA[0], joint.anchorA[1]];
  const nb = vector(b, [0, 0, 1]);
  const insertion = vector(a, [...d, 0]);
  if (
    Math.abs(vector(a, [0, 0, 1]).dot(nb)) > Math.sin(Math.PI / 180) ||
    Math.abs(insertion.dot(nb)) < ANGLE_COS
  ) {
    return '板面或插入方向不正交，插舌会斜切承接板；请校正板面与插舌方向。';
  }
  if (Math.abs(joint.anchorA[2]) > SURFACE) {
    return '插舌锚点必须位于纸片厚度中心；当前截面与实体厚度不一致。';
  }
  // Legacy projects use the host mid-plane as the anchor; newer connectors use the tongue centre.
  // Derive the actual tip from geometry instead of requiring either convention, then verify the root.
  const tipOffset = firstOutside(a, c, d);
  const rootOffset = tipOffset - tab.depth;
  if (tipOffset <= GEOM || rootOffset >= GEOM) {
    return '锚点不在真实插舌材料内部，请将其放到插舌内并对准槽口。';
  }
  const tabRing = strip(c, d, w, rootOffset, tipOffset, -tab.width / 2, tab.width / 2);
  const areaTolerance = Math.max(GEOM, tab.width * tab.depth * 1e-7);
  if (missingArea(a, tabRing) > areaTolerance) {
    return '插舌元数据范围内缺少真实材料或被孔洞切断；请修复插舌轮廓，不能只填写尺寸。';
  }
  const probe = Math.min(0.03, tab.depth / 10, tab.width / 10);
  const inset = Math.min(probe, tab.width / 4);
  if (
    occupiedArea(
      a,
      strip(c, d, w, tipOffset + GEOM, tipOffset + probe, -tab.width / 2 + inset, tab.width / 2 - inset),
    ) > GEOM ||
    missingArea(
      a,
      strip(c, d, w, rootOffset - probe, rootOffset, -tab.width / 2 + inset, tab.width / 2 - inset),
    ) > GEOM
  ) {
    return '标记的插舌尖端没有实际外边界，或根部没有连续材料；请让元数据对应真实插舌。';
  }
  for (const sign of [-1, 1]) {
    if (
      occupiedArea(
        a,
        strip(
          c,
          d,
          w,
          rootOffset + probe,
          tipOffset - probe,
          sign < 0 ? -tab.width / 2 - probe : tab.width / 2 + GEOM,
          sign < 0 ? -tab.width / 2 - GEOM : tab.width / 2 + probe,
        ),
      ) > GEOM
    ) {
      return '插舌宽度与真实两侧边界不符；元数据不能代替实际切出的插舌。';
    }
  }
  const base = worldToLocal(b, localToWorld(a, [c[0] + d[0] * rootOffset, c[1] + d[1] * rootOffset, 0]));
  const tip = worldToLocal(b, localToWorld(a, [c[0] + d[0] * tipOffset, c[1] + d[1] * tipOffset, 0]));
  const sign = Math.sign(insertion.dot(nb));
  if (
    Math.abs(base[2] + (sign * b.thickness) / 2) > 0.05 ||
    Math.min(base[2], tip[2]) > -b.thickness / 2 + GEOM ||
    Math.max(base[2], tip[2]) < b.thickness / 2 - GEOM
  ) {
    return '插舌未贯穿承接板，或根部未贴合承接面；请校正深度和装配位置。';
  }
  const hostPoint = worldToLocal(b, localToWorld(a, joint.anchorA));
  const host: Vec2 = [hostPoint[0], hostPoint[1]];
  const toHostDirection = (v: Vec3) => {
    const q = vector(a, v).applyQuaternion(partQuaternion(b).invert());
    return new THREE.Vector2(q.x, q.y).normalize().toArray() as Vec2;
  };
  const widthDir = toHostDirection([...w, 0]);
  const thickDir = toHostDirection([0, 0, 1]);
  const section = strip(
    host,
    widthDir,
    thickDir,
    -tab.width / 2,
    tab.width / 2,
    -a.thickness / 2,
    a.thickness / 2,
  );
  if (occupiedArea(b, section) > Math.max(GEOM, tab.width * a.thickness * 1e-7)) {
    return '承接板没有容纳整个实体插舌截面的真实孔槽；请挖通孔/边槽，四个角可通过不代表中间材料已切除。';
  }
  const allowedGap = Math.min(0.5, Math.max(0.05, joint.clearance / 2 + 0.03));
  let openSides = 0;
  for (const [axis, half] of [
    [widthDir, tab.width / 2],
    [thickDir, a.thickness / 2],
  ] as [Vec2, number][]) {
    for (const side of [-1, 1]) {
      const first = firstMaterial(b, host, [axis[0] * side, axis[1] * side]);
      if (!Number.isFinite(first)) {
        openSides++;
        continue;
      }
      if (first - half > allowedGap + GEOM || first - half < -SURFACE) {
        return `实际孔槽与插舌的单侧间隙 ${(first - half).toFixed(3)} mm 超过当前配合允许值 ${allowedGap.toFixed(3)} mm；请按板厚和插舌尺寸重建槽口。`;
      }
    }
  }
  if (openSides > 1) {
    return '插舌周围没有足够槽壁定位（至少需要三侧材料）；不能把放在轮廓外或巨大开口内当作插接。';
  }
}

function crossLapProblem(a: Part, b: Part, joint: Joint): string | undefined {
  if (joint.tab) {
    return '十字半插不能使用单插舌元数据；请移除错误参数并建立两片互补的开放半槽。';
  }
  const na = vector(a, [0, 0, 1]);
  const nb = vector(b, [0, 0, 1]);
  if (Math.abs(na.dot(nb)) > Math.sin(Math.PI / 180)) {
    return '十字半插需要正交板面和相向开放槽，请先校正两片方向。';
  }
  if (Math.abs(joint.anchorA[2]) > SURFACE || Math.abs(joint.anchorB[2]) > SURFACE) {
    return '半插锚点必须位于两板中面交线和槽底附近。';
  }
  const line = na.clone().cross(nb).normalize();
  const notch = (part: Part, anchor: Vec3, other: Part, directionSign: number) => {
    const local = line.clone().multiplyScalar(directionSign).applyQuaternion(partQuaternion(part).invert());
    const d: Vec2 = [local.x, local.y];
    const w: Vec2 = [-local.y, local.x];
    const c: Vec2 = [anchor[0], anchor[1]];
    const end = Math.max(...part.outline.map((p) => (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1]));
    if (end < Math.max(0.5, other.thickness / 2)) {
      return false;
    }
    const half = other.thickness / 2;
    const gap = Math.min(0.5, Math.max(0.05, joint.clearance / 2 + 0.03));
    // The whole thickness strip must reach the outside: a closed hole cannot substitute for an open half-slot.
    if (occupiedArea(part, strip(c, d, w, 0.02, end + 0.02, -half, half)) > GEOM) {
      return false;
    }
    const back = firstMaterial(part, c, [-d[0], -d[1]]);
    if (
      !Number.isFinite(back) ||
      back > gap + SURFACE ||
      missingArea(part, strip(c, d, w, -back - 0.2, -back - 0.02, -half + 0.01, half - 0.01)) > GEOM
    ) {
      return false;
    }
    for (const side of [-1, 1]) {
      const at = side * (half + gap + 0.02);
      if (missingArea(part, strip(c, d, w, 0.1, end - 0.02, at - 0.01, at + 0.01)) > GEOM) {
        return false;
      }
    }
    return true;
  };
  if (![1, -1].some((sign) => notch(a, joint.anchorA, b, sign) && notch(b, joint.anchorB, a, -sign))) {
    return '未找到两片相向且互补的真实开放半槽，或槽宽、槽底、剩余槽壁不匹配；请各切一条约对方板厚加配合间隙的半槽，并把槽底对齐。';
  }
}

export function inspectConnections(
  project: Project,
  onProgress: (ratio: number, message: string) => void = () => {},
): ConnectionInspection {
  const result: ConnectionInspection = {
    validJoints: [],
    invalidJoints: [],
    connectedComponents: [],
    unconnectedPartIds: [],
    diagnostics: [],
  };
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const graph = new Map(project.parts.map((p) => [p.id, new Set<string>()]));
  const duplicateKeys = new Set<string>();
  const fail = (joint: Joint, code: string, message: string) => {
    result.invalidJoints.push(joint.id);
    result.diagnostics.push({
      severity: 'error',
      code,
      jointId: joint.id,
      partId: joint.partA,
      relatedPartId: joint.partB,
      moduleId: parts.get(joint.partA)?.moduleId ?? undefined,
      message: `连接“${joint.name}”：${message}`,
    });
  };
  result.diagnostics.push(...linkDiagnostics(project));
  const projectionResults = new Map<string, string | undefined>();
  let checked = 0;
  for (const joint of project.joints) {
    onProgress(checked++ / project.joints.length, `核对真实连接 ${checked}/${project.joints.length}`);
    const a = parts.get(joint.partA);
    const b = parts.get(joint.partB);
    if (!a || !b) {
      fail(joint, 'CONNECTION_INVALID_REFERENCE', '引用了不存在的片件，请删除失效连接或重新指定两片实体。');
      continue;
    }
    if (a.id === b.id) {
      fail(joint, 'CONNECTION_SELF_REFERENCE', '连接两端是同一片实体，不能建立装配关系。');
      continue;
    }
    if (!['glue', 'tab-slot', 'cross-lap'].includes(joint.type)) {
      fail(joint, 'CONNECTION_UNKNOWN_TYPE', '连接方式无法识别，必须明确选择并实现插接、十字半插或胶接。');
      continue;
    }
    if (
      ![...joint.anchorA, ...joint.anchorB, joint.clearance].every(Number.isFinite) ||
      joint.clearance < 0
    ) {
      fail(joint, 'CONNECTION_INVALID_ARGUMENT', '锚点和配合间隙必须为有效有限数值。');
      continue;
    }
    const forward = a.id < b.id;
    const endpoints = forward
      ? [a.id, joint.anchorA, b.id, joint.anchorB]
      : [b.id, joint.anchorB, a.id, joint.anchorA];
    const key = JSON.stringify([joint.type, ...endpoints]);
    if (duplicateKeys.has(key)) {
      fail(joint, 'CONNECTION_DUPLICATE', '相同片件、类型和锚点已有连接，请删除重复记录。');
      continue;
    }
    duplicateKeys.add(key);
    try {
      let problem: string | undefined;
      if (
        joint.type !== 'glue' &&
        distance(localToWorld(a, joint.anchorA), localToWorld(b, joint.anchorB)) >
          Math.max(0.03, Math.min(0.2, joint.clearance / 2))
      ) {
        problem = '两端锚点未对齐，请移动实体或调整真实接头位置；增大间隙不能替代装配对齐。';
      }
      const projection = findLink(project, joint);
      if (!problem && projection) {
        if (!projectionResults.has(projection.id)) {
          projectionResults.set(projection.id, verifyLink(project, projection));
        }
        problem = projectionResults.get(projection.id);
      } else if (!problem) {
        problem =
          joint.type === 'glue'
            ? inspectGlueSurfaceProblem(a, b, joint)
            : joint.type === 'tab-slot'
              ? insertionProblem(a, b, joint)
              : crossLapProblem(a, b, joint);
      }
      if (problem) {
        fail(
          joint,
          joint.type === 'glue'
            ? 'CONNECTION_GLUE_INVALID'
            : joint.type === 'tab-slot'
              ? 'CONNECTION_TAB_SLOT_INVALID'
              : 'CONNECTION_CROSS_LAP_INVALID',
          problem,
        );
        continue;
      }
      const contact = inspectSolidPair(a, b, {
        contactToleranceMm:
          joint.type === 'glue' ? GLUE_GAP : Math.min(0.5, Math.max(0.05, joint.clearance / 2 + 0.03)),
      });
      if (contact.intersects) {
        fail(
          joint,
          'CONNECTION_SOLID_INTERSECTION',
          `${a.code} 与 ${b.code} 有真实材料穿插（${contact.penetrationMm.toFixed(3)} mm）；连接记录和胶接都不能豁免穿模，请实际挖孔、开槽或调整位置。`,
        );
        continue;
      }
      if (!contact.contact) {
        fail(
          joint,
          'CONNECTION_NO_CONTACT',
          `${a.code} 与 ${b.code} 没有实际配合接触，最短间距 ${contact.distanceMm.toFixed(3)} mm；请调整装配位置。`,
        );
        continue;
      }
      result.validJoints.push(joint.id);
      graph.get(a.id)!.add(b.id);
      graph.get(b.id)!.add(a.id);
    } catch (error) {
      fail(
        joint,
        'CONNECTION_CHECK_FAILED',
        `真实几何无法完成检查：${(error as Error).message}；请先修复轮廓再重检。`,
      );
    }
  }
  const seen = new Set<string>();
  for (const part of project.parts) {
    if (!graph.get(part.id)!.size && project.parts.length > 1) {
      result.unconnectedPartIds.push(part.id);
      result.diagnostics.push({
        severity: 'error',
        code: 'PART_WITHOUT_VALID_CONNECTION',
        partId: part.id,
        moduleId: part.moduleId ?? undefined,
        message: `${part.code}（${part.name}）没有有效实体连接；隐藏、锁定和模块分组不会代替插接/半插/胶接，请定义并完成真实连接。`,
      });
    }
    if (seen.has(part.id)) {
      continue;
    }
    const queue = [part.id];
    const component: string[] = [];
    seen.add(part.id);
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      component.push(id);
      for (const next of graph.get(id)!) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    result.connectedComponents.push(component);
  }
  if (result.connectedComponents.length > 1) {
    result.diagnostics.push({
      severity: 'error',
      code: 'ASSEMBLY_DISCONNECTED',
      message: `全部片件分成 ${result.connectedComponents.length} 个互不连接的实体组件：${result.connectedComponents.map((ids, i) => `${i + 1}：[${ids.map((id) => parts.get(id)!.code).join('、')}]`).join('；')}。请补齐真实连接；独立成品应拆为单独工程，模块分组不代表连接。`,
    });
  }
  onProgress(1, `真实连接检查完成 ${checked}/${project.joints.length}`);
  return result;
}
