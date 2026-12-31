import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { normalizeProfile } from '../core/geometry';
import type { Vec3 } from '../core/types';
import { convexPrisms } from './colliders';
import type { PhysicsPart } from './types';

// A matching skin keeps the two broad faces at the actual sheet surfaces. The
// numerical envelope on a side wall is at most one micron per non-box sheet.
export const MAX_CORE_INSET_MM = 0.001;

function rectangularSheet(p: PhysicsPart, orientation: THREE.Quaternion, offset: Vec3) {
  if (p.holes.length || p.outline.length !== 4) {
    return;
  }
  const ring = normalizeProfile(p).outline;
  if (ring.length !== 4) {
    return;
  }
  const [a, b, c, d] = ring;
  const u = new THREE.Vector2(b[0] - a[0], b[1] - a[1]);
  const v = new THREE.Vector2(d[0] - a[0], d[1] - a[1]);
  const width = u.length();
  const height = v.length();
  // A diagonally cut or notched plate must never be replaced by its bounding box.
  if (
    !width ||
    !height ||
    Math.abs(u.dot(v)) > 1e-12 * width * height ||
    Math.hypot(c[0] - b[0] - v.x, c[1] - b[1] - v.y) > 1e-10
  ) {
    return;
  }
  const center = new THREE.Vector3((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, 0).applyQuaternion(orientation);
  const rotation = orientation
    .clone()
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(u.y, u.x)));
  return RAPIER.ColliderDesc.cuboid(width / 2, height / 2, p.thickness / 2)
    .setTranslation(offset[0] + center.x, offset[1] + center.y, offset[2] + center.z)
    .setRotation(rotation);
}

/** Rapier uses mm and kg. Keep exact mass, including the holes and assembly offsets. */
export function sheetCollider(p: PhysicsPart, rotation: THREE.Quaternion, offset: Vec3, density: number) {
  const box = rectangularSheet(p, rotation, offset);
  if (box) {
    return { desc: box.setDensity(density), cellCount: 1, insetMm: 0, box: true };
  }
  // Coincident support faces can give convex-vs-convex a reversed normal and
  // a spurious penetration of the *sum* of the two thicknesses. Separate only
  // the collision cores. Keep the actual polygon, every void, and all cut paths.
  const insetMm = Math.min(MAX_CORE_INSET_MM, p.thickness * 0.01);
  const thickness = p.thickness - 2 * insetMm;
  const cells = convexPrisms({ ...p, thickness }, 1).map((vertices) => {
    const hull = RAPIER.ColliderDesc.convexHull(vertices);
    if (!hull) {
      throw Object.assign(new Error(p.code + ' 无法生成有厚度碰撞体'), { code: 'PHYSICS_COLLIDER_ERROR' });
    }
    return hull.shape;
  });
  if (!cells.length) {
    throw Object.assign(new Error(p.code + ' 没有可模拟的实体区域'), { code: 'PHYSICS_COLLIDER_ERROR' });
  }
  const desc =
    cells.length === 1
      ? new RAPIER.ColliderDesc(cells[0])
      : RAPIER.ColliderDesc.compound(
          cells,
          cells.map(() => ({ x: 0, y: 0, z: 0 })),
          cells.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
        );
  desc
    .setTranslation(...offset)
    .setRotation(rotation)
    .setContactSkin(insetMm)
    .setDensity((density * p.thickness) / thickness);
  return { desc, cellCount: cells.length, insetMm, box: false };
}
