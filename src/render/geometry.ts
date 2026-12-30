import * as THREE from 'three';
import type { Part, Project, Vec3, PlaybackState } from '../core/types';

export interface Bounds2 {
  x: number;
  y: number;
  width: number;
  height: number;
}
export function bounds2(part: Pick<Part, 'outline'>): Bounds2 {
  const xs = part.outline.map((p) => p[0]);
  const ys = part.outline.map((p) => p[1]);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}
function signedArea(points: number[][]) {
  return (
    points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length];
      return sum + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2
  );
}
export function makePartGeometry(part: Part): THREE.ExtrudeGeometry {
  if (part.outline.length < 3 || !(part.thickness > 0)) {
    throw new Error(`零件 ${part.code || part.id} 的轮廓或厚度无效`);
  }
  const outline = signedArea(part.outline) > 0 ? part.outline : [...part.outline].reverse();
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(...p)));
  for (const raw of part.holes) {
    if (raw.length < 3) {
      continue;
    }
    const points = signedArea(raw) < 0 ? raw : [...raw].reverse();
    shape.holes.push(new THREE.Path(points.map((p) => new THREE.Vector2(...p))));
  }
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: part.thickness,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  geometry.translate(0, 0, -part.thickness / 2);
  const bounds = bounds2(part);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  geometry.clearGroups();
  let previous = -1;
  let start = 0;
  for (let i = 0; i < position.count; i++) {
    const front = normal.getZ(i) > 0.5;
    const back = normal.getZ(i) < -0.5;
    const u = (position.getX(i) - bounds.x) / (bounds.width || 1);
    uv.setXY(i, back ? 1 - u : u, (position.getY(i) - bounds.y) / (bounds.height || 1));
    if (i % 3 !== 0) {
      continue;
    }
    const index = front ? (part.flipPrint ? 1 : 0) : back ? (part.flipPrint ? 0 : 1) : 2;
    if (index !== previous) {
      if (previous >= 0) {
        geometry.addGroup(start, i - start, previous);
      }
      previous = index;
      start = i;
    }
  }
  if (previous >= 0) {
    geometry.addGroup(start, position.count - start, previous);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
export function partQuaternion(part: Pick<Part, 'rotation'>): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...(part.rotation.map(THREE.MathUtils.degToRad) as Vec3), 'XYZ'),
  );
}
export function partCenter(part: Part): THREE.Vector3 {
  const b = bounds2(part);
  return new THREE.Vector3(b.x + b.width / 2, b.y + b.height / 2, 0)
    .applyQuaternion(partQuaternion(part))
    .add(new THREE.Vector3(...part.position));
}
export function projectCenter(project: Project): THREE.Vector3 {
  const points = project.parts.filter((p) => p.visible).map(partCenter);
  if (!points.length) {
    return new THREE.Vector3();
  }
  return new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
}
export interface PartPose {
  position: Vec3;
  rotation: Vec3;
  visible: boolean;
  dimmed: boolean;
  active: boolean;
}
export function stepStart(project: Project, index: number): number {
  return project.steps.slice(0, index).reduce((t, s) => t + Math.max(0.001, s.duration), 0);
}
export interface PoseContext {
  center: THREE.Vector3;
  firstUse: Map<string, number>;
  activeIndex: number;
  activeStart: number;
}
export function poseContext(project: Project, playback: PlaybackState): PoseContext {
  let activeIndex = project.steps.findIndex((step) => step.id === playback.stepId);
  const firstUse = new Map<string, number>();
  let time = 0;
  let activeStart = 0;
  project.steps.forEach((step, i) => {
    step.partIds.forEach((id) => {
      if (!firstUse.has(id)) {
        firstUse.set(id, i);
      }
    });
    if (activeIndex < 0 && playback.time < time + Math.max(0.001, step.duration)) {
      activeIndex = i;
    }
    time += Math.max(0.001, step.duration);
  });
  if (activeIndex < 0) {
    activeIndex = project.steps.length - 1;
  }
  if (activeIndex >= 0) {
    activeStart = stepStart(project, activeIndex);
  }
  return { center: projectCenter(project), firstUse, activeIndex, activeStart };
}
export function samplePartPose(
  project: Project,
  part: Part,
  playback: PlaybackState,
  explosion = 0,
  context?: PoseContext,
): PartPose {
  const result: PartPose = {
    position: [...part.position],
    rotation: [...part.rotation],
    visible: part.visible,
    dimmed: false,
    active: false,
  };
  const sequence = playback.stepId !== null || playback.playing || playback.time > 0;
  const center = context?.center || projectCenter(project);
  const origin = partCenter(part);
  if (!sequence || !project.steps.length) {
    if (explosion > 0) {
      const dir = origin.clone().sub(center);
      if (dir.lengthSq() < 0.001) {
        dir.set(0, 1, 0);
      }
      dir.normalize().multiplyScalar(explosion * Math.max(30, origin.distanceTo(center) * 0.5));
      result.position = new THREE.Vector3(...part.position).add(dir).toArray() as Vec3;
    }
    return result;
  }
  let activeIndex = context?.activeIndex ?? project.steps.findIndex((step) => step.id === playback.stepId);
  if (activeIndex < 0) {
    activeIndex = project.steps.findIndex((_, i) => playback.time < stepStart(project, i + 1));
    if (activeIndex < 0) {
      activeIndex = project.steps.length - 1;
    }
  }
  const firstUse = context
    ? (context.firstUse.get(part.id) ?? -1)
    : project.steps.findIndex((step) => step.partIds.includes(part.id));
  result.visible = part.visible && (firstUse < 0 || firstUse <= activeIndex);
  const active = project.steps[activeIndex];
  result.active = active.partIds.includes(part.id);
  result.dimmed = !result.active && (firstUse < 0 || firstUse < activeIndex);
  if (result.active) {
    const raw = THREE.MathUtils.clamp(
      (playback.time - (context?.activeStart ?? stepStart(project, activeIndex))) /
        Math.max(0.001, active.duration),
      0,
      1,
    );
    const eased = raw * raw * (3 - 2 * raw);
    const direction = new THREE.Vector3(...active.direction);
    if (direction.lengthSq() > 0) {
      direction.normalize();
    }
    const distance = active.distance * Math.max(1 - eased, explosion);
    result.position = new THREE.Vector3(...part.position)
      .addScaledVector(direction, distance)
      .toArray() as Vec3;
  }
  return result;
}
export function flatLayout(project: Project): Map<string, Vec3> {
  const visible = project.parts.filter((p) => p.visible);
  const area = visible.reduce((a, p) => {
    const b = bounds2(p);
    return a + (b.width + 12) * (b.height + 12);
  }, 0);
  const width = Math.max(100, Math.sqrt(area) * 1.5);
  const result = new Map<string, Vec3>();
  let x = 0;
  let y = 0;
  let row = 0;
  for (const part of visible) {
    const b = bounds2(part);
    if (x > 0 && x + b.width > width) {
      x = 0;
      y -= row + 18;
      row = 0;
    }
    result.set(part.id, [x - b.x, y - b.y - b.height, 0]);
    x += b.width + 18;
    row = Math.max(row, b.height);
  }
  return result;
}
