/** Exact local-neighbour queries for the existing four-attempt label rule.
 * Buckets replace scanning every previously placed label on every frame. */
export function createLabelPlacement() {
  const bins = new Map<string, Array<[number, number]>>();
  const key = (x: number, y: number) => x + ',' + y;
  const overlaps = (x: number, y: number) => {
    const bx = Math.floor(x / 55);
    const by = Math.floor(y / 21);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (
          bins.get(key(bx + dx, by + dy))?.some((p) => Math.abs(p[0] - x) < 55 && Math.abs(p[1] - y) < 21)
        ) {
          return true;
        }
      }
    }
    return false;
  };
  return {
    place(x: number, y: number) {
      for (let i = 0; i < 4 && overlaps(x, y); i++) {
        y += 22;
      }
      const k = key(Math.floor(x / 55), Math.floor(y / 21));
      const bin = bins.get(k);
      if (bin) {
        bin.push([x, y]);
      } else {
        bins.set(k, [[x, y]]);
      }
      return y;
    },
  };
}
