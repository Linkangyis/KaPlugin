import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { EditorError, type Part, type Vec2, type Vec3, type Joint, type Project } from './types';
import { overlappingItems, spatialTree, type SpatialBox } from './spatial-index';

export const GEOMETRY_EPS = 1e-7;
const invalid = (message: string): never => {
  throw new EditorError('INVALID_GEOMETRY', message);
};
export const rectangle = (x: number, y: number, width: number, height: number): Vec2[] => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
];
export const signedArea = (ring: Vec2[]) =>
  ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
export const partArea = (part: Pick<Part, 'outline' | 'holes'>) =>
  Math.abs(signedArea(part.outline)) - part.holes.reduce((a, h) => a + Math.abs(signedArea(h)), 0);
const same = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= GEOMETRY_EPS;
const side = (a: Vec2, b: Vec2, p: Vec2) => {
  const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const e = GEOMETRY_EPS * Math.hypot(b[0] - a[0], b[1] - a[1]);
  return c > e ? 1 : c < -e ? -1 : 0;
};
const onSegment = (p: Vec2, a: Vec2, b: Vec2) =>
  side(a, b, p) === 0 &&
  p[0] >= Math.min(a[0], b[0]) - GEOMETRY_EPS &&
  p[0] <= Math.max(a[0], b[0]) + GEOMETRY_EPS &&
  p[1] >= Math.min(a[1], b[1]) - GEOMETRY_EPS &&
  p[1] <= Math.max(a[1], b[1]) + GEOMETRY_EPS;
const intersects = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => {
  const x = side(a, b, c);
  const y = side(a, b, d);
  const z = side(c, d, a);
  const w = side(c, d, b);
  return (
    (x * y < 0 && z * w < 0) ||
    (x === 0 && onSegment(c, a, b)) ||
    (y === 0 && onSegment(d, a, b)) ||
    (z === 0 && onSegment(a, c, d)) ||
    (w === 0 && onSegment(b, c, d))
  );
};
const ringEdges = (ring: Vec2[]) =>
  ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length];
    return {
      a,
      b,
      index,
      box: {
        min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), 0],
        max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), 0],
      } as SpatialBox,
    };
  });
export function normalizeRing(input: Vec2[]): Vec2[] {
  if (!Array.isArray(input)) {
    return invalid('轮廓必须是坐标数组');
  }
  const ring = input.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) {
      return invalid('轮廓坐标必须是两个有限数值');
    }
    return [...p] as Vec2;
  });
  if (ring.length > 1 && same(ring[0], ring.at(-1)!)) {
    ring.pop();
  }
  if (ring.length < 3) {
    return invalid('轮廓至少需要三个点');
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    if (same(a, b)) {
      return invalid('轮廓含零长度边');
    }
    if (side(a, b, c) === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) {
      return invalid('轮廓边重叠或回折');
    }
  }
  const edges = ringEdges(ring);
  const tree = spatialTree(edges, (e) => e.box);
  for (const edge of edges) {
    for (const other of overlappingItems(tree, edge.box, (e) => e.box, -GEOMETRY_EPS)) {
      const i = edge.index;
      const j = other.index;
      if (j <= i || j === i + 1 || (i === 0 && j === ring.length - 1)) {
        continue;
      }
      if (intersects(edge.a, edge.b, other.a, other.b)) {
        return invalid('轮廓自交或自接触');
      }
    }
  }
  if (Math.abs(signedArea(ring)) < GEOMETRY_EPS * GEOMETRY_EPS) {
    return invalid('轮廓面积为零');
  }
  return ring;
}
export function pointInRing(p: Vec2, ring: Vec2[]): number {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j];
    const b = ring[i];
    if (onSegment(p, a, b)) {
      return 0;
    }
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside ? 1 : -1;
}
const indexedRing = (ring: Vec2[]) => {
  const edges = ringEdges(ring);
  const tree = spatialTree(edges, (e) => e.box);
  return { ring, edges, tree, box: tree.box };
};
const ringsIntersect = (a: ReturnType<typeof indexedRing>, b: ReturnType<typeof indexedRing>) => {
  if (a.edges.length > b.edges.length) {
    [a, b] = [b, a];
  }
  for (const edge of a.edges) {
    for (const other of overlappingItems(b.tree, edge.box, (e) => e.box, -GEOMETRY_EPS)) {
      if (intersects(edge.a, edge.b, other.a, other.b)) {
        return true;
      }
    }
  }
  return false;
};
export function normalizeProfile(profile: Pick<Part, 'outline' | 'holes'>): {
  outline: Vec2[];
  holes: Vec2[][];
} {
  const outline = normalizeRing(profile.outline);
  const holes = profile.holes.map(normalizeRing);
  if (holes.length) {
    const outer = indexedRing(outline);
    const inner = holes.map((ring, index) => ({ ...indexedRing(ring), index }));
    const tree = spatialTree(inner, (h) => h.box);
    for (const hole of inner) {
      if (pointInRing(hole.ring[0], outline) !== 1 || ringsIntersect(hole, outer)) {
        return invalid('孔洞越过或接触外轮廓；边缘开槽请使用插槽工具');
      }
      for (const other of overlappingItems(tree, hole.box, (h) => h.box, -GEOMETRY_EPS)) {
        if (
          other.index < hole.index &&
          (ringsIntersect(hole, other) ||
            pointInRing(hole.ring[0], other.ring) >= 0 ||
            pointInRing(other.ring[0], hole.ring) >= 0)
        ) {
          return invalid('孔洞相交、接触或嵌套');
        }
      }
    }
  }
  return {
    outline: signedArea(outline) > 0 ? outline : outline.reverse(),
    holes: holes.map((h) => (signedArea(h) < 0 ? h : h.reverse())),
  };
}
export const validateProfile = normalizeProfile;
export function partBounds(part: Pick<Part, 'outline'>) {
  let x = Infinity;
  let y = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of part.outline) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  return { x, y, width: maxX - x, height: maxY - y, w: maxX - x, h: maxY - y, maxX, maxY };
}
export function partQuaternion(part: Pick<Part, 'rotation'>) {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...(part.rotation.map(THREE.MathUtils.degToRad) as Vec3), 'XYZ'),
  );
}
export function partMatrix(part: Pick<Part, 'position' | 'rotation'>) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...part.position),
    partQuaternion(part),
    new THREE.Vector3(1, 1, 1),
  );
}
export function localToWorld(part: Pick<Part, 'position' | 'rotation'>, point: Vec3): Vec3 {
  return new THREE.Vector3(...point).applyMatrix4(partMatrix(part)).toArray() as Vec3;
}
export function worldToLocal(part: Pick<Part, 'position' | 'rotation'>, point: Vec3): Vec3 {
  return new THREE.Vector3(...point).applyMatrix4(partMatrix(part).invert()).toArray() as Vec3;
}
export function createPartGeometry(
  part: Pick<Part, 'outline' | 'holes' | 'thickness'>,
): THREE.ExtrudeGeometry {
  if (!Number.isFinite(part.thickness) || part.thickness <= GEOMETRY_EPS) {
    return invalid('板厚必须大于零');
  }
  const profile = normalizeProfile(part);
  const shape = new THREE.Shape(profile.outline.map((p) => new THREE.Vector2(...p)));
  shape.holes = profile.holes.map((h) => new THREE.Path(h.map((p) => new THREE.Vector2(...p))));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: part.thickness,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -part.thickness / 2);
  const b = partBounds(part);
  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (positions.getX(i) - b.x) / b.width, (positions.getY(i) - b.y) / b.height);
  }
  return geometry;
}
export const makePartGeometry = createPartGeometry;
export function booleanProfile(
  profile: Pick<Part, 'outline' | 'holes'>,
  polygon: Vec2[],
  operation: 'union' | 'difference',
) {
  const normalized = normalizeProfile(profile);
  const operand = normalizeRing(polygon);
  const result = polygonClipping[operation]([normalized.outline, ...normalized.holes], [operand]);
  if (result.length !== 1) {
    return invalid(result.length === 0 ? '操作会删除整个零件' : '操作产生分离区域，请拆成独立零件');
  }
  return normalizeProfile({ outline: result[0][0] as Vec2[], holes: result[0].slice(1) as Vec2[][] });
}
export function orientedRectangle(center: Vec2, width: number, depth: number, angle = 0): Vec2[] {
  const radians = THREE.MathUtils.degToRad(angle);
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return rectangle(-width / 2, -depth / 2, width, depth).map(([x, y]) => [
    center[0] + x * c - y * s,
    center[1] + x * s + y * c,
  ]);
}
export { jointCheck } from '../projection/links';
export function checkStandardJoint(project: Project, joint: Joint) {
  const a = project.parts.find((p) => p.id === joint.partA);
  const b = project.parts.find((p) => p.id === joint.partB);
  if (!a || !b) {
    throw new EditorError('INVALID_REFERENCE', '连接引用的零件不存在');
  }
  const worldA = localToWorld(a, joint.anchorA);
  const worldB = localToWorld(b, joint.anchorB);
  const distance = new THREE.Vector3(...worldA).distanceTo(new THREE.Vector3(...worldB));
  const na = new THREE.Vector3(0, 0, 1).applyQuaternion(partQuaternion(a));
  const nb = new THREE.Vector3(0, 0, 1).applyQuaternion(partQuaternion(b));
  const normalAngle = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(Math.abs(na.dot(nb)), 0, 1)));
  const anchorAligned =
    distance <=
    (joint.type === 'glue' ? 0.2 : Math.max(0.001, Math.min(0.2, joint.clearance / 2))) + GEOMETRY_EPS;
  const orientationValid = joint.type === 'glue' ? true : Math.abs(normalAngle - 90) <= 1;
  let fitsSlot: boolean | null = null;
  let insertionDirectionValid: boolean | null = null;
  let passesThroughHost: boolean | null = null;
  if (joint.type === 'tab-slot' && joint.tab) {
    const direction = new THREE.Vector2(...joint.tab.direction).normalize();
    const across = new THREE.Vector2(-direction.y, direction.x);
    const hostPoint = worldToLocal(b, worldA);
    const insertionWorld = new THREE.Vector3(direction.x, direction.y, 0).applyQuaternion(partQuaternion(a));
    insertionDirectionValid = Math.abs(insertionWorld.dot(nb)) >= Math.cos(THREE.MathUtils.degToRad(1));
    const ends = [-1, 1].map(
      (sign) =>
        worldToLocal(
          b,
          localToWorld(a, [
            joint.anchorA[0] + ((direction.x * joint.tab!.depth) / 2) * sign,
            joint.anchorA[1] + ((direction.y * joint.tab!.depth) / 2) * sign,
            joint.anchorA[2],
          ]),
        )[2],
    );
    passesThroughHost =
      Math.min(...ends) <= -b.thickness / 2 + GEOMETRY_EPS &&
      Math.max(...ends) >= b.thickness / 2 - GEOMETRY_EPS;
    const hole = b.holes.find((h) => pointInRing([hostPoint[0], hostPoint[1]], h) >= 0);
    fitsSlot = !!hole && insertionDirectionValid;
    if (hole) {
      for (const sign of [-1, 1]) {
        for (const depth of [-1, 1]) {
          const local: Vec3 = [
            joint.anchorA[0] + ((across.x * joint.tab.width) / 2) * sign,
            joint.anchorA[1] + ((across.y * joint.tab.width) / 2) * sign,
            joint.anchorA[2] + (a.thickness / 2) * depth,
          ];
          const p = worldToLocal(b, localToWorld(a, local));
          if (pointInRing([p[0], p[1]], hole) < 0) {
            fitsSlot = false;
          }
        }
      }
    }
  }
  return {
    jointId: joint.id,
    distance,
    worldA,
    worldB,
    normalAngle,
    anchorAligned,
    orientationValid,
    fitsSlot,
    insertionDirectionValid,
    passesThroughHost,
    aligned: anchorAligned && orientationValid && fitsSlot !== false && passesThroughHost !== false,
    scope:
      joint.type === 'tab-slot' && joint.tab ? 'anchor-orientation-tab-section' : 'anchor-and-orientation',
  };
}
export function measureParts(parts: Part[]) {
  const box = new THREE.Box3();
  let area = 0;
  let volume = 0;
  const items = parts.map((p) => {
    const b = partBounds(p);
    const a = partArea(p);
    area += a;
    volume += a * p.thickness;
    for (const point of p.outline) {
      for (const z of [-p.thickness / 2, p.thickness / 2]) {
        box.expandByPoint(new THREE.Vector3(...localToWorld(p, [...point, z])));
      }
    }
    return {
      partId: p.id,
      width: b.width,
      height: b.height,
      thickness: p.thickness,
      area: a,
      volume: a * p.thickness,
    };
  });
  return {
    units: 'mm',
    items,
    area,
    volume,
    bounds: parts.length
      ? { min: box.min.toArray(), max: box.max.toArray(), size: box.getSize(new THREE.Vector3()).toArray() }
      : null,
  };
}
