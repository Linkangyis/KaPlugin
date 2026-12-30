import { EditorError, type Part, type Vec2, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partQuaternion, pointInRing, worldToLocal } from '../core/geometry';
import * as THREE from 'three';

export interface FixedAxisBoardRotor {
  id: string;
  axisWorldMm: Vec2;
  parts: readonly Part[];
}
export interface RotationEnvelopePair {
  movingPartId: string;
  framePartId: string;
  proof: 'z-separated' | 'outside-frame-xy-envelope' | 'inside-real-hole' | 'unresolved';
  guaranteedGapMm: number | null;
}
export interface FrameEnvelopeReport {
  status: 'passed' | 'incomplete';
  checkedPairs: number;
  pairs: RotationEnvelopePair[];
  scope: string;
}
const EPS = 1e-8;
const finiteTuple = (input: number[], length: number) =>
  Array.isArray(input) && input.length === length && input.every(Number.isFinite);

function pointSegmentDistance(point: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}
function parallelToZ(part: Part) {
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(partQuaternion(part));
  return Math.hypot(normal.x, normal.y) < 1e-12;
}
function validateBoard(part: Part) {
  if (
    !finiteTuple(part.position, 3) ||
    !finiteTuple(part.rotation, 3) ||
    !Number.isFinite(part.thickness) ||
    part.thickness <= 0
  ) {
    throw new EditorError('INVALID_ROTATION_ENVELOPE', '旋转包络的板件坐标与板厚无效');
  }
  return normalizeProfile(part);
}
function worldBounds(part: Part) {
  const profile = validateBoard(part);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const [x, y] of profile.outline) {
    for (const z of [-part.thickness / 2, part.thickness / 2]) {
      const point = localToWorld(part, [x, y, z]);
      if (!point.every(Number.isFinite)) {
        throw new EditorError('INVALID_ROTATION_ENVELOPE', '机架世界包络超出有限数值范围');
      }
      point.forEach((value, axis) => {
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      });
    }
  }
  return { part, profile, min, max };
}

/** Full-turn conservative geometry proof, independent of the contact integrator.
 * It proves separation from a fixed frame; it does NOT prove the axis is supported.
 * Rotating material is enclosed by an exact disk radius and constant Z slab.
 * Any undecidable pair is incomplete, never certified from sparse poses. */
export function inspectFixedAxisFrameEnvelopes(
  rotors: readonly FixedAxisBoardRotor[],
  frameParts: readonly Part[],
): FrameEnvelopeReport {
  const frames = frameParts.map(worldBounds);
  const pairs: RotationEnvelopePair[] = [];
  for (const rotor of rotors) {
    if (!rotor.id || !finiteTuple(rotor.axisWorldMm, 2)) {
      throw new EditorError('INVALID_ROTATION_ENVELOPE', '旋转包络必须有明确的有限轴心');
    }
    for (const part of rotor.parts) {
      const profile = validateBoard(part);
      if (!parallelToZ(part)) {
        throw new EditorError('UNSUPPORTED_ROTATION_ENVELOPE', '此包络证明仅支持世界 Z 轴及平行板件');
      }
      let radius = 0;
      for (const [x, y] of profile.outline) {
        const point = localToWorld(part, [x, y, 0]);
        radius = Math.max(
          radius,
          Math.hypot(point[0] - rotor.axisWorldMm[0], point[1] - rotor.axisWorldMm[1]),
        );
      }
      if (!Number.isFinite(radius)) {
        throw new EditorError('INVALID_ROTATION_ENVELOPE', '旋转半径超出有限数值范围');
      }
      const zmin = part.position[2] - part.thickness / 2;
      const zmax = part.position[2] + part.thickness / 2;
      for (const frame of frames) {
        const result: RotationEnvelopePair = {
          movingPartId: part.id,
          framePartId: frame.part.id,
          proof: 'unresolved',
          guaranteedGapMm: null,
        };
        const zgap = Math.max(zmin - frame.max[2], frame.min[2] - zmax);
        if (zgap > EPS) {
          result.proof = 'z-separated';
          result.guaranteedGapMm = zgap;
        } else {
          const [cx, cy] = rotor.axisWorldMm;
          const dx = Math.max(0, frame.min[0] - cx, cx - frame.max[0]);
          const dy = Math.max(0, frame.min[1] - cy, cy - frame.max[1]);
          const outside = Math.hypot(dx, dy) - radius;
          if (outside > EPS) {
            result.proof = 'outside-frame-xy-envelope';
            result.guaranteedGapMm = outside;
          } else if (parallelToZ(frame.part)) {
            const local = worldToLocal(frame.part, [cx, cy, frame.part.position[2]]);
            const center: Vec2 = [local[0], local[1]];
            for (const hole of frame.profile.holes) {
              if (pointInRing(center, hole) <= 0) {
                continue;
              }
              const clearance =
                hole.reduce(
                  (best, a, i) =>
                    Math.min(best, pointSegmentDistance(center, a, hole[(i + 1) % hole.length])),
                  Infinity,
                ) - radius;
              if (clearance > EPS) {
                result.proof = 'inside-real-hole';
                result.guaranteedGapMm = clearance;
                break;
              }
            }
          }
        }
        pairs.push(result);
      }
    }
  }
  return {
    status: pairs.every((pair) => pair.proof !== 'unresolved') ? 'passed' : 'incomplete',
    checkedPairs: pairs.length,
    pairs,
    scope:
      '固定世界 Z 轴、平行旋转板件对静止机架的完整任意角包络证明；真实孔洞保留，不用帧采样。轴承支承、胶接、机架稳定和运动件之间的接触须另行验证。',
  };
}
