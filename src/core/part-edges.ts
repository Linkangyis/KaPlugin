import { normalizeProfile } from './geometry';
import type { Part, Vec2 } from './types';

/** Geometric edge order matches the normalized outer contour used for cutting. */
export function partEdges(part: Part) {
  const ring = normalizeProfile(part).outline;
  return ring.map((start, index) => {
    const end = ring[(index + 1) % ring.length];
    const x = end[0] - start[0];
    const y = end[1] - start[1];
    const length = Math.hypot(x, y);
    const direction: Vec2 = [y / length, -x / length];
    const center: Vec2 = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
    return {
      edgeIndex: index,
      start,
      end,
      center,
      length,
      angle: (Math.atan2(direction[1], direction[0]) * 180) / Math.PI,
      direction,
    };
  });
}
