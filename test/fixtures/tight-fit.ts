import * as THREE from 'three';
import { createProject } from '../../src/core/defaults';
import { localToWorld, rectangle } from '../../src/core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../../src/core/types';

/** A removable slotted beam carried by three 1.5 mm tongues, with 0.025 mm clearance per side.
 * Only the posts are glued to the free-standing base; the beam is never welded or pinned. */
export function tightFitProject(): Project {
  const p = createProject('近间隙插槽物理基准');
  const part = (id: string, position: Vec3, rotation: Vec3, outline: Vec2[], holes: Vec2[][] = []): Part => ({
    id,
    code: id,
    name: id,
    outline,
    holes,
    thickness: 1.5,
    position,
    rotation,
    moduleId: null,
    materialId: p.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  });
  p.parts.push(part('base', [0, 0.75, 0], [-90, 0, 0], rectangle(-80, -25, 160, 50)));
  const xs = [-60, 0, 60];
  for (const [i, x] of xs.entries()) {
    const id = `post${i + 1}`;
    p.parts.push(
      part(
        id,
        [x, 1.5, 0],
        [0, -90, 0],
        [
          [-5, 0],
          [5, 0],
          [5, 40],
          [-5, 40],
          [-5, 31.5],
          [-6.5, 31.5],
          [-6.5, 28.5],
          [-5, 28.5],
        ],
      ),
    );
    p.joints.push({
      id: `base-${id}`,
      name: `${id} 底边胶接`,
      type: 'glue',
      partA: 'base',
      partB: id,
      anchorA: [x, 0, 0.75],
      anchorB: [0, 0, 0],
      clearance: 0.05,
      notes: '',
    });
    p.joints.push({
      id: `beam-${id}`,
      name: `${id} 插入横梁闭槽`,
      type: 'tab-slot',
      partA: id,
      partB: 'beam',
      anchorA: [-5.75, 30, 0],
      anchorB: [x, 0, 0],
      clearance: 0.05,
      tab: { width: 3, depth: 1.5, direction: [-1, 0] },
      notes: '',
    });
  }
  p.parts.push(
    part(
      'beam',
      [0, 31.5, -5.75],
      [0, 0, 0],
      rectangle(-70, -3.1, 140, 6.2),
      xs.map((x) => rectangle(x - 0.775, -1.525, 1.55, 3.05)),
    ),
  );
  return p;
}

/** Change coordinate representation, preserving every world-space vertex and connection anchor. */
export function rebasePartOrigins(source: Project): Project {
  const p = structuredClone(source);
  const shifts = new Map<string, Vec2>();
  for (const [i, part] of p.parts.entries()) {
    const shift: Vec2 = [180 + i * 7, -220 + i * 3];
    shifts.set(part.id, shift);
    part.position = localToWorld(part, [...shift, 0]);
    const rebase = ([x, y]: Vec2): Vec2 => [x - shift[0], y - shift[1]];
    part.outline = part.outline.map(rebase);
    part.holes = part.holes.map((h) => h.map(rebase));
  }
  for (const j of p.joints) {
    for (const side of ['A', 'B'] as const) {
      const shift = shifts.get(j[`part${side}`])!;
      const a = j[`anchor${side}`];
      j[`anchor${side}`] = [a[0] - shift[0], a[1] - shift[1], a[2]];
    }
  }
  return p;
}

export function finalPhysicsProject(
  source: Project,
  report: {
    parts: {
      partId: string;
      finalPosition: Vec3;
      finalRotationQuaternion: [number, number, number, number];
    }[];
  },
): Project {
  const p = structuredClone(source);
  for (const part of p.parts) {
    const r = report.parts.find((a) => a.partId === part.id)!;
    part.position = [...r.finalPosition];
    const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(...r.finalRotationQuaternion), 'XYZ');
    part.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  return p;
}
