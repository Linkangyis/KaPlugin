// Isolated technology spike. This is not the editor's production domain model.
import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';

export const EPS = 1e-7; // mm; explicit proof-fixture tolerance, not manufacturing tolerance.
export const rect = (x, y, width, height) => [
  [x, y],
  [x + width, y],
  [x + width, y + height],
  [x, y + height],
];
export const signedArea = (ring) =>
  ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
export const profileArea = ({ outline, holes = [] }) =>
  Math.abs(signedArea(outline)) - holes.reduce((sum, ring) => sum + Math.abs(signedArea(ring)), 0);
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= EPS;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const side = (a, b, p) => {
  const c = cross(a, b, p);
  const tolerance = EPS * Math.hypot(b[0] - a[0], b[1] - a[1]);
  return c > tolerance ? 1 : c < -tolerance ? -1 : 0;
};
const onSegment = (p, a, b) =>
  side(a, b, p) === 0 &&
  p[0] >= Math.min(a[0], b[0]) - EPS &&
  p[0] <= Math.max(a[0], b[0]) + EPS &&
  p[1] >= Math.min(a[1], b[1]) - EPS &&
  p[1] <= Math.max(a[1], b[1]) + EPS;

function intersects(a, b, c, d) {
  const s1 = side(a, b, c);
  const s2 = side(a, b, d);
  const s3 = side(c, d, a);
  const s4 = side(c, d, b);
  return (
    (s1 * s2 < 0 && s3 * s4 < 0) ||
    (s1 === 0 && onSegment(c, a, b)) ||
    (s2 === 0 && onSegment(d, a, b)) ||
    (s3 === 0 && onSegment(a, c, d)) ||
    (s4 === 0 && onSegment(b, c, d))
  );
}

export function cleanRing(input) {
  if (!Array.isArray(input)) {
    throw new Error('轮廓必须是坐标数组');
  }
  const ring = input.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) {
      throw new Error('轮廓坐标必须是两个有限数值');
    }
    return [...p];
  });
  if (ring.length > 1 && same(ring[0], ring.at(-1))) {
    ring.pop();
  }
  return ring;
}

export function validateRing(input) {
  const ring = cleanRing(input);
  if (ring.length < 3) {
    throw new Error('轮廓至少需要三个点');
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    if (same(a, b)) {
      throw new Error('轮廓含零长度边');
    }
    if (side(a, b, c) === 0 && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) {
      throw new Error('轮廓边重叠或回折');
    }
    for (let j = i + 1; j < ring.length; j++) {
      if (j === i + 1 || (i === 0 && j === ring.length - 1)) {
        continue;
      }
      if (intersects(a, b, ring[j], ring[(j + 1) % ring.length])) {
        throw new Error('轮廓自交或自接触');
      }
    }
  }
  if (Math.abs(signedArea(ring)) < EPS * EPS) {
    throw new Error('轮廓面积为零');
  }
  return ring;
}

// -1 outside, 0 boundary, +1 strictly inside.
export function pointInRing(p, ring) {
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

const ringsIntersect = (a, b) =>
  a.some((p, i) => b.some((q, j) => intersects(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));

export function validateProfile(profile) {
  const outline = validateRing(profile.outline);
  const holes = (profile.holes ?? []).map(validateRing);
  for (let i = 0; i < holes.length; i++) {
    const hole = holes[i];
    if (pointInRing(hole[0], outline) !== 1 || ringsIntersect(hole, outline)) {
      throw new Error('孔洞越过或接触外轮廓；边缘开槽必须使用差集');
    }
    for (let j = 0; j < i; j++) {
      if (
        ringsIntersect(hole, holes[j]) ||
        pointInRing(hole[0], holes[j]) >= 0 ||
        pointInRing(holes[j][0], hole) >= 0
      ) {
        throw new Error('孔洞互相重叠、接触或嵌套');
      }
    }
  }
  return {
    outline: signedArea(outline) > 0 ? outline : outline.reverse(),
    holes: holes.map((r) => (signedArea(r) < 0 ? r : r.reverse())),
  };
}

export function extrudeProfile(profile, thicknessMm) {
  if (!Number.isFinite(thicknessMm) || thicknessMm <= EPS) {
    throw new Error('板厚必须大于零');
  }
  const valid = validateProfile(profile);
  const shape = new THREE.Shape(valid.outline.map((p) => new THREE.Vector2(...p)));
  shape.holes = valid.holes.map((r) => new THREE.Path(r.map((p) => new THREE.Vector2(...p))));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessMm,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -thicknessMm / 2);
  return geometry;
}

export function inspectGeometry(geometry) {
  const positions = geometry.getAttribute('position');
  const vertices = new Set();
  const edges = new Map();
  const v = (i) => new THREE.Vector3().fromBufferAttribute(positions, i);
  const key = (p) =>
    p
      .toArray()
      .map((n) => Math.round(n * 1e5))
      .join(','); // Float32 mesh weld, 0.00001 mm.
  let signedVolume = 0;
  let frontArea = 0;
  let backArea = 0;
  let degenerateTriangles = 0;
  for (let i = 0; i < positions.count; i += 3) {
    const p = [v(i), v(i + 1), v(i + 2)];
    const keys = p.map(key);
    const normal = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]));
    const area = normal.length() / 2;
    if (area <= EPS * EPS) {
      degenerateTriangles++;
    }
    if (Math.abs(p[0].z - p[1].z) < EPS && Math.abs(p[0].z - p[2].z) < EPS) {
      if (p[0].z > 0) {
        frontArea += area;
      } else {
        backArea += area;
      }
    }
    signedVolume += p[0].dot(p[1].clone().cross(p[2])) / 6;
    keys.forEach((k) => vertices.add(k));
    for (let j = 0; j < 3; j++) {
      const a = keys[j];
      const b = keys[(j + 1) % 3];
      const k = [a, b].sort().join('|');
      const e = edges.get(k) ?? { count: 0, orientation: 0 };
      e.count++;
      e.orientation += a < b ? 1 : -1;
      edges.set(k, e);
    }
  }
  return {
    triangleCount: positions.count / 3,
    weldedVertexCount: vertices.size,
    edgeCount: edges.size,
    openOrNonManifoldEdges: [...edges.values()].filter((e) => e.count !== 2).length,
    inconsistentEdges: [...edges.values()].filter((e) => e.orientation !== 0).length,
    eulerCharacteristic: vertices.size - edges.size + positions.count / 3,
    degenerateTriangles,
    volumeMm3: Math.abs(signedVolume),
    frontAreaMm2: frontArea,
    backAreaMm2: backArea,
  };
}

export function booleanProfile(profile, operandRing, operation) {
  const base = validateProfile(profile);
  const operand = validateRing(operandRing);
  if (!['union', 'difference'].includes(operation)) {
    throw new Error('未知布尔操作');
  }
  const result = polygonClipping[operation]([base.outline, ...base.holes], [operand]);
  if (result.length !== 1) {
    throw new Error(result.length === 0 ? '操作会删除整个零件' : '操作产生多个分离区域；需要拆成独立零件');
  }
  return validateProfile({ outline: result[0][0], holes: result[0].slice(1) });
}

export function matrixFromTransform({ positionMm, quaternion }) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...positionMm),
    new THREE.Quaternion(...quaternion),
    new THREE.Vector3(1, 1, 1),
  );
}

export function inspectTabSlot({
  hostMatrix,
  childMatrix,
  tabProfile,
  childThicknessMm,
  hostThicknessMm,
  slot,
}) {
  const childToHost = hostMatrix.clone().invert().multiply(childMatrix);
  const corners = tabProfile.flatMap(([x, y]) =>
    [-childThicknessMm / 2, childThicknessMm / 2].map((z) =>
      new THREE.Vector3(x, y, z).applyMatrix4(childToHost),
    ),
  );
  const rectMin = [Math.min(...slot.map((p) => p[0])), Math.min(...slot.map((p) => p[1]))];
  const rectMax = [Math.max(...slot.map((p) => p[0])), Math.max(...slot.map((p) => p[1]))];
  const minMargins = corners.map((p) =>
    Math.min(p.x - rectMin[0], rectMax[0] - p.x, p.y - rectMin[1], rectMax[1] - p.y),
  );
  const zRange = [Math.min(...corners.map((p) => p.z)), Math.max(...corners.map((p) => p.z))];
  return {
    fits: corners.every((p) => pointInRing([p.x, p.y], slot) >= 0),
    passesThroughHost: zRange[0] < -hostThicknessMm / 2 && zRange[1] > hostThicknessMm / 2,
    minMarginMm: Math.min(...minMargins),
    zRangeMm: zRange,
    centerMm: new THREE.Box3().setFromPoints(corners).getCenter(new THREE.Vector3()).toArray(),
  };
}
