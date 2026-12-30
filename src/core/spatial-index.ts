import type { Vec3 } from './types';

/** Conservative AABBs only prune impossible pairs; callers retain their exact predicates. */
export interface SpatialBox {
  min: Vec3;
  max: Vec3;
}
export interface SpatialNode<T> {
  box: SpatialBox;
  count: number;
  left?: SpatialNode<T>;
  right?: SpatialNode<T>;
  items?: T[];
}
export const boxesOverlap = (a: SpatialBox, b: SpatialBox, tolerance = 0) =>
  a.min.every((v, i) => Math.min(a.max[i], b.max[i]) - Math.max(v, b.min[i]) >= tolerance);
export const boxDistanceSquared = (a: SpatialBox, b: SpatialBox) =>
  a.min.reduce((sum, v, i) => sum + Math.max(0, v - b.max[i], b.min[i] - a.max[i]) ** 2, 0);
export function spatialTree<T>(items: T[], bounds: (item: T) => SpatialBox): SpatialNode<T> {
  const box: SpatialBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const item of items) {
    const b = bounds(item);
    for (let i = 0; i < 3; i++) {
      box.min[i] = Math.min(box.min[i], b.min[i]);
      box.max[i] = Math.max(box.max[i], b.max[i]);
    }
  }
  if (items.length <= 8) {
    return { box, count: items.length, items };
  }
  const centers: SpatialBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const item of items) {
    const b = bounds(item);
    for (let i = 0; i < 3; i++) {
      const c = b.min[i] + b.max[i];
      centers.min[i] = Math.min(centers.min[i], c);
      centers.max[i] = Math.max(centers.max[i], c);
    }
  }
  let axis = 0;
  for (let i = 1; i < 3; i++) {
    if (centers.max[i] - centers.min[i] > centers.max[axis] - centers.min[axis]) {
      axis = i;
    }
  }
  const ordered = items.slice().sort((a, b) => {
    const aa = bounds(a);
    const bb = bounds(b);
    return aa.min[axis] + aa.max[axis] - bb.min[axis] - bb.max[axis];
  });
  const middle = Math.floor(items.length / 2);
  return {
    box,
    count: items.length,
    left: spatialTree(ordered.slice(0, middle), bounds),
    right: spatialTree(ordered.slice(middle), bounds),
  };
}
export function* overlappingItems<T>(
  node: SpatialNode<T>,
  box: SpatialBox,
  bounds: (item: T) => SpatialBox,
  tolerance = 0,
): Generator<T> {
  if (!boxesOverlap(node.box, box, tolerance)) {
    return;
  }
  if (node.items) {
    for (const item of node.items) {
      if (boxesOverlap(bounds(item), box, tolerance)) {
        yield item;
      }
    }
  } else {
    yield* overlappingItems(node.left!, box, bounds, tolerance);
    yield* overlappingItems(node.right!, box, bounds, tolerance);
  }
}
/** Near-first branch-and-bound with a live bound, no quadratic pair list or heap. */
export function visitNearestPairs<T>(
  a: SpatialNode<T>,
  b: SpatialNode<T>,
  bounds: (item: T) => SpatialBox,
  maximum: () => number,
  visit: (a: T, b: T) => void,
): void {
  if (boxDistanceSquared(a.box, b.box) > maximum() + 1e-10) {
    return;
  }
  if (a.items && b.items) {
    const pairs = a.items
      .flatMap((x) => b.items!.map((y) => ({ a: x, b: y, d: boxDistanceSquared(bounds(x), bounds(y)) })))
      .sort((x, y) => x.d - y.d);
    for (const pair of pairs) {
      if (pair.d > maximum() + 1e-10) {
        break;
      }
      visit(pair.a, pair.b);
    }
    return;
  }
  const branches: [SpatialNode<T>, SpatialNode<T>][] =
    !a.items && (b.items || a.count >= b.count)
      ? [
          [a.left!, b],
          [a.right!, b],
        ]
      : [
          [a, b.left!],
          [a, b.right!],
        ];
  branches.sort((x, y) => boxDistanceSquared(x[0].box, x[1].box) - boxDistanceSquared(y[0].box, y[1].box));
  for (const [x, y] of branches) {
    visitNearestPairs(x, y, bounds, maximum, visit);
  }
}
