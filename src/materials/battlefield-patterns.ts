/** Tileable printed scenery surfaces. Coordinates are tile UVs, not screen pixels. */
export interface BattlefieldPatternPreset {
  id: string;
  pattern: string;
  colors: readonly string[];
  seed: number;
}

export type BattlefieldSampler = (u: number, v: number, out: Float64Array) => void;

const TAU = Math.PI * 2;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const fract = (x: number) => x - Math.floor(x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function noise(u: number, v: number, n: number, seed: number): number {
  return noiseXY(u, v, n, n, seed);
}

function noiseXY(u: number, v: number, nx: number, ny: number, seed: number): number {
  const x = u * nx;
  const y = v * ny;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % nx) + nx) % nx;
  const y0 = ((iy % ny) + ny) % ny;
  const x1 = (x0 + 1) % nx;
  const y1 = (y0 + 1) % ny;
  return mix(
    mix(hash(x0, y0, seed), hash(x1, y0, seed), sx),
    mix(hash(x0, y1, seed), hash(x1, y1, seed), sx),
    sy,
  );
}

function rgb(hex: string): [number, number, number] {
  const s = hex.replace('#', '');
  const h = parseInt(
    s.length === 3
      ? s
          .split('')
          .map((c) => c + c)
          .join('')
      : s,
    16,
  );
  return [(h >>> 16) & 255, (h >>> 8) & 255, h & 255];
}

/**
 * The small feature table is built once per tile (at most 144 sites / 9 KiB).
 * Sampling allocates no arrays, objects, canvases or raster-sized caches. Integer
 * noise frequencies and wrapped sites keep geometry/detail continuous at seams.
 */
export function createBattlefieldSampler(preset: BattlefieldPatternPreset): BattlefieldSampler | null {
  const { id, pattern } = preset;
  if (
    ![
      'soil',
      'sand',
      'tracks',
      'crater',
      'gravel',
      'rubble',
      'cobbles',
      'damaged-paving',
      'weathered-boards',
      'damaged-plaster',
      'sandbags',
      'worn-steel',
    ].includes(pattern)
  ) {
    return null;
  }
  let seed = preset.seed | 0;
  for (let i = 0; i < id.length; i++) {
    seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  }
  const dark = rgb(preset.colors[0] ?? '#35332d');
  const base = rgb(preset.colors[1] ?? '#777062');
  const light = rgb(preset.colors[2] ?? '#b5aa91');
  const coarseSeed = seed ^ 0x29a31;
  const fineSeed = seed ^ 0x7ab831;
  const detailSeed = seed ^ 0x378ba;
  const dry = id === 'dry-earth';
  const clay = id === 'churned-clay';
  const snow = id === 'muddy-snow';
  const grass = id === 'grass-earth';
  const wet = id === 'wet-trench-mud';
  const ash = id === 'scorched-earth';
  const wheel = id === 'wheel-rut-earth';
  const dune = id === 'windblown-dunes';
  const beach = id === 'beach-sand';
  const checker = id === 'damaged-checker-tile';
  const asphalt = id === 'cracked-asphalt';
  const terra = id === 'broken-terracotta';
  const charred = id === 'charred-floorboards';
  const whiteBoards = id === 'chipped-white-boards';
  const dampBoards = id === 'damp-cellar-boards';
  const exposed = id === 'exposed-brick-plaster';
  const bunker = id === 'damp-bunker-concrete';
  const moss = id === 'mossy-cobbles';
  const corrugated = id === 'rusted-corrugated-steel';
  const olive = id === 'chipped-olive-steel';
  const siteCount =
    pattern === 'gravel'
      ? id === 'ballast-stone'
        ? 9
        : 12
      : pattern === 'rubble'
        ? 7
        : pattern === 'soil'
          ? grass
            ? 12
            : 5
          : 6;
  const sites = new Float64Array(siteCount * siteCount * 8);
  for (let y = 0; y < siteCount; y++) {
    for (let x = 0; x < siteCount; x++) {
      const k = (y * siteCount + x) * 8;
      const angle = hash(x, y, seed ^ 713) * TAU;
      sites[k] = 0.18 + 0.64 * hash(x, y, seed ^ 89);
      sites[k + 1] = 0.18 + 0.64 * hash(x, y, seed ^ 97);
      sites[k + 2] = Math.cos(angle);
      sites[k + 3] = Math.sin(angle);
      sites[k + 4] = 0.65 + 0.6 * hash(x, y, seed ^ 31);
      sites[k + 5] = hash(x, y, seed ^ 41);
      sites[k + 6] = 0.45 + 0.27 * hash(x, y, seed ^ 11);
      sites[k + 7] = hash(x, y, seed ^ 53);
    }
  }
  // Scratch feature outputs are closure scalars; no per-pixel temporary records.
  let nearest = 0;
  let second = 0;
  let siteTint = 0;
  let siteKind = 0;
  let localX = 0;
  let localY = 0;
  function feature(u: number, v: number, shape: number): void {
    const x = u * siteCount;
    const y = v * siteCount;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    nearest = 100;
    second = 100;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const gx = ix + ox;
        const gy = iy + oy;
        const wx = (gx + siteCount) % siteCount;
        const wy = (gy + siteCount) % siteCount;
        const k = (wy * siteCount + wx) * 8;
        const dx = x - gx - sites[k];
        const dy = y - gy - sites[k + 1];
        const rx = dx * sites[k + 2] + dy * sites[k + 3];
        const ry = -dx * sites[k + 3] + dy * sites[k + 2];
        const ax = rx * sites[k + 4];
        const ay = ry / sites[k + 4];
        const d =
          shape === 0
            ? dx * dx + dy * dy
            : shape === 1
              ? Math.sqrt(ax * ax + ay * ay)
              : Math.max(
                  Math.abs(ax) * 0.83 + Math.abs(ay) * 0.55,
                  Math.abs(ay) * 1.03,
                  ax * 0.5 - ay * 0.67,
                );
        if (d < nearest) {
          second = nearest;
          nearest = d;
          siteTint = sites[k + 5];
          siteKind = sites[k + 7];
          localX = rx;
          localY = ry;
        } else if (d < second) {
          second = d;
        }
      }
    }
  }
  function color(out: Float64Array, t: number, grain: number): void {
    t = clamp(t);
    const a = t < 0.5 ? dark : base;
    const b = t < 0.5 ? base : light;
    const f = t < 0.5 ? t * 2 : t * 2 - 1;
    out[0] = Math.max(0, Math.min(255, mix(a[0], b[0], f) + grain));
    out[1] = Math.max(0, Math.min(255, mix(a[1], b[1], f) + grain));
    out[2] = Math.max(0, Math.min(255, mix(a[2], b[2], f) + grain));
  }
  function tint(out: Float64Array, r: number, g: number, b: number, amount: number): void {
    const t = clamp(amount);
    out[0] = mix(out[0], r, t);
    out[1] = mix(out[1], g, t);
    out[2] = mix(out[2], b, t);
  }
  return (rawU: number, rawV: number, out: Float64Array): void => {
    const u = fract(rawU);
    const v = fract(rawV);
    const broad = noise(u, v, 4, coarseSeed);
    const medium = noise(u, v, 19, fineSeed);
    const fine = noise(u, v, 127, detailSeed);
    const grit = (fine - 0.5) * 20;
    const ground = 0.3 + broad * 0.3 + medium * 0.13;
    if (pattern === 'soil') {
      let t = ground;
      if (dry || clay) {
        feature(u + 0.012 * (medium - 0.5), v + 0.012 * (medium - 0.5), 0);
        const seam = second - nearest;
        t = dry
          ? mix(0.11 + medium * 0.1, 0.38 + siteTint * 0.27 + medium * 0.11, smooth(0.012, 0.075, seam))
          : 0.26 + siteTint * 0.24 + Math.max(0, 1 - nearest) * 0.13 + (localX - localY) * 0.09;
        color(out, t, grit);
        return;
      }
      if (wet) {
        const shore = broad + 0.19 * (medium - 0.5);
        const pool = smooth(0.59, 0.64, shore);
        t = mix(ground, 0.19 + broad * 0.12, pool);
        color(out, t, grit * (1 - pool * 0.92));
        const sheen = pool * smooth(0.7, 0.84, noise(u + 0.02, v, 4, coarseSeed)) * 0.2;
        tint(out, 109, 113, 102, sheen);
        const clods = (1 - smooth(0.008, 0.05, Math.abs(shore - 0.6))) * smooth(0.55, 0.74, fine);
        tint(out, 111, 96, 65, clods * 0.45);
        return;
      }
      if (snow) {
        color(out, ground, grit);
        const bank = smooth(0.43, 0.64, broad + 0.16 * (medium - 0.5));
        tint(out, 205 + fine * 31, 203 + fine * 29, 184 + fine * 28, bank);
        return;
      }
      if (ash) {
        color(out, 0.19 + medium * 0.27 + broad * 0.12, grit * 0.7);
        const flake = smooth(0.72, 0.85, fine) * smooth(0.48, 0.66, medium);
        tint(out, 168, 163, 148, flake * 0.8);
        return;
      }
      color(out, t, grit);
      if (grass) {
        feature(u, v, 1);
        const blade = Math.abs(localX + 0.28 * localY + 0.13 * localY * localY);
        const tuft = (1 - smooth(0.018, 0.044, blade)) * (1 - smooth(0.1, 0.47, Math.abs(localY)));
        const secondBlade =
          (1 - smooth(0.012, 0.03, Math.abs(localX - 0.4 * localY - 0.1))) *
          (1 - smooth(0.09, 0.38, Math.abs(localY + 0.07)));
        tint(
          out,
          132 + siteTint * 32,
          125 + siteTint * 28,
          71 + siteTint * 20,
          Math.max(tuft, secondBlade) * 0.86,
        );
      }
      return;
    }
    if (pattern === 'sand') {
      const wave = Math.sin(TAU * (v * (dune ? 12 : 22) + 0.58 * broad + 0.19 * medium));
      const ridge = wave * 0.055 + Math.max(0, wave) * 0.055;
      color(out, 0.47 + broad * 0.14 + ridge + (medium - 0.5) * 0.065, grit * (beach ? 1.3 : 0.55));
      if (beach) {
        const pebble = smooth(0.8, 0.9, fine) * smooth(0.48, 0.7, medium);
        tint(out, 104, 97, 79, pebble * 0.85);
      }
      return;
    }
    if (pattern === 'tracks') {
      const bend = 0.014 * Math.sin(TAU * v);
      const a = Math.abs(u - (0.255 + bend));
      const b = Math.abs(u - (0.745 + bend));
      const distance = Math.min(a, b);
      const width = wheel ? 0.035 : 0.095;
      const lane = 1 - smooth(width, width + 0.014, distance);
      const berm = (1 - smooth(0.007, 0.034, Math.abs(distance - width - 0.014))) * 0.15;
      const phase = fract(v * (wheel ? 32 : 17) + (u < 0.5 ? 0 : 0.42));
      const bar = 1 - smooth(0.13, 0.25, Math.abs(phase - 0.5));
      const tread = wheel ? 0.035 * Math.sin(TAU * (u * 100 + v * 3)) : bar * 0.12;
      color(
        out,
        ground + berm - lane * ((wheel ? 0.23 : 0.18) + tread) + (medium - 0.5) * 0.03,
        grit * (1 - lane * 0.4),
      );
      return;
    }
    if (pattern === 'crater') {
      let depression = 0;
      let rim = 0;
      let ejecta = 0;
      for (let i = 0; i < 3; i++) {
        const cx = i === 0 ? 0.28 : i === 1 ? 0.78 : 0.66;
        const cy = i === 0 ? 0.34 : i === 1 ? 0.79 : 0.13;
        const r = i === 0 ? 0.22 : i === 1 ? 0.155 : 0.1;
        let dx = u - cx;
        let dy = v - cy;
        dx -= Math.round(dx);
        dy -= Math.round(dy);
        const angle = Math.atan2(dy, dx);
        const jagged =
          1 + 0.09 * Math.sin(angle * 5 + i) + 0.065 * Math.sin(angle * 13) + 0.19 * (medium - 0.5);
        const d = Math.sqrt(dx * dx + dy * dy) / (r * jagged);
        depression = Math.max(depression, 1 - smooth(0.5, 0.93, d));
        rim = Math.max(
          rim,
          (1 - smooth(0.075, 0.24, Math.abs(d - 1))) *
            (0.65 - (0.5 * dx) / r - (0.34 * dy) / r) *
            (0.45 + medium),
        );
        const rays = smooth(0.35, 0.82, Math.sin(angle * 19 + medium * 3));
        ejecta = Math.max(
          ejecta,
          (1 - smooth(1.04, 1.7, d)) * smooth(0.55, 0.75, medium) * (0.4 + rays * 0.6),
        );
      }
      color(
        out,
        ground - depression * (0.21 + medium * 0.15) + rim * 0.24 - ejecta * 0.09,
        grit * (1 + rim * 0.5),
      );
      const scattered = smooth(0.71, 0.84, fine) * clamp(rim + ejecta);
      tint(out, 149, 134, 102, scattered * 0.64);
      return;
    }
    if (pattern === 'gravel' || pattern === 'rubble') {
      const rubble = pattern === 'rubble';
      const angular = rubble || id === 'ballast-stone';
      feature(u, v, angular ? 2 : 1);
      const radius = (rubble ? 0.19 : 0.22) + siteKind * (rubble ? 0.31 : 0.3);
      const edge = radius - nearest;
      const piece = smooth(-0.018, 0.025, edge);
      const facet = rubble ? localX * 0.14 - localY * 0.19 : (localX - localY) * 0.13;
      const rock = 0.33 + siteTint * 0.27 + facet + medium * 0.1;
      const bevel = (1 - smooth(0.035, 0.1, edge)) * (localY < 0 ? 0.1 : -0.11);
      // A second, sparse population of tiny chips sits in the dusty gaps.
      const mx = u * 37;
      const my = v * 37;
      const mi = Math.floor(mx);
      const mj = Math.floor(my);
      const mh = hash(mi, mj, seed ^ 877);
      const tx = fract(mx) - (0.24 + 0.52 * mh);
      const ty = fract(my) - (0.24 + 0.52 * hash(mi, mj, seed ^ 911));
      const smallD = Math.max(Math.abs(tx) * 0.9 + Math.abs(ty) * 0.5, Math.abs(ty));
      const smallR = 0.04 + mh * 0.14;
      const chip = (1 - smooth(smallR * 0.62, smallR, smallD)) * smooth(0.11, 0.21, mh);
      const powder = 0.3 + broad * 0.14 + medium * 0.07 + chip * (mh > 0.55 ? 0.16 : -0.1);
      color(out, mix(powder, rock + bevel, piece), grit * 0.75);
      // Brick and plaster fragments retain recognizable material among gray dust.
      if (id === 'rubble-brick') {
        tint(out, 126, 117, 98, (1 - piece) * 0.38);
        if (siteKind > 0.56) {
          tint(out, 130 + siteTint * 35, 78 + siteTint * 27, 51 + siteTint * 23, piece * 0.58);
        } else {
          tint(out, 138, 130, 110, piece * 0.28);
        }
      }
      if (id === 'debris-plaster') {
        tint(out, 203 + siteTint * 26, 196 + siteTint * 23, 179 + siteTint * 22, piece * 0.7);
      }
      if (id === 'rubble-charred') {
        tint(out, 48, 47, 41, piece * siteKind * 0.68);
      }
      // A few broken faces expose a lighter irregular interior, never alpha holes.
      if (rubble && siteKind > 0.68) {
        const fracture = 1 - smooth(0.013, 0.034, Math.abs(localX + 0.36 * localY - 0.055));
        tint(out, 177, 162, 139, fracture * piece * 0.28);
      }
      return;
    }
    if (pattern === 'cobbles') {
      const y = v * 8;
      const row = Math.floor(y);
      const fy = fract(y);
      const x = u * 6 + (row % 2) * 0.5;
      const ix = Math.floor(x);
      const fx = fract(x);
      const stone = hash(ix % 6, row, seed ^ 37);
      const missing = stone < 0.085;
      const warp = (medium - 0.5) * 0.055;
      const edge = Math.min(fx, 1 - fx, fy * 0.83, (1 - fy) * 0.83) + warp;
      const face = smooth(0.035, 0.085, edge) * (missing ? 0 : 1);
      const shade = (0.5 - fx) * 0.05 + (0.5 - fy) * 0.1;
      const bevel = (1 - smooth(0.085, 0.145, edge)) * (fy < 0.5 ? 0.12 : -0.09);
      color(
        out,
        mix(0.15 + broad * 0.2, 0.36 + stone * 0.25 + medium * 0.08 + shade + bevel, face),
        grit * 0.6,
      );
      if (moss) {
        tint(
          out,
          71 + medium * 23,
          82 + medium * 21,
          42 + medium * 12,
          (1 - face) * smooth(0.34, 0.62, broad) * 0.72,
        );
      }
      return;
    }
    if (pattern === 'damaged-paving') {
      if (asphalt) {
        feature(u + 0.008 * (medium - 0.5), v + 0.008 * (medium - 0.5), 0);
        const seam = second - nearest;
        color(out, mix(0.085, 0.31 + broad * 0.16 + medium * 0.08, smooth(0.005, 0.03, seam)), grit * 0.72);
        tint(out, 165, 160, 144, smooth(0.79, 0.9, fine) * 0.42);
        return;
      }
      const n = checker ? 8 : terra ? 6 : 3;
      const x = u * n;
      const y = v * n;
      const col = Math.floor(x);
      const row = Math.floor(y);
      const fx = fract(x);
      const fy = fract(y);
      const tile = hash(col, row, seed ^ 67);
      const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
      const chipped = edge - Math.max(0, 0.5 - medium) * 0.12;
      const face = smooth(0.022, 0.052, chipped);
      const broken = tile < 0.16;
      const crackY =
        0.23 + tile * 0.5 + (fx - 0.5) * (hash(col, row, seed ^ 9) - 0.5) * 1.3 + (medium - 0.5) * 0.04;
      const crack = 1 - smooth(0.008, 0.023, Math.abs(fy - crackY));
      let t = 0.45 + tile * 0.16 + (medium - 0.5) * 0.13;
      if (checker) {
        t = (col + row) % 2 === 0 ? 0.66 + tile * 0.12 : 0.17 + tile * 0.1;
      }
      if (broken) {
        t -= smooth(crackY - 0.01, crackY + 0.01, fy) * 0.13;
      }
      t = mix(0.22 + broad * 0.12, t, face) - crack * (broken ? 0.19 : 0.065) * face;
      color(out, t, grit * 0.6);
      const grime = smooth(0.59, 0.78, broad + 0.15 * medium);
      tint(out, 69, 62, 45, grime * 0.52);
      return;
    }
    if (pattern === 'weathered-boards') {
      const x = u * 10;
      const col = Math.floor(x);
      const fx = fract(x);
      const fy = fract(v + hash(col, 0, seed ^ 91));
      const board = hash(col, 0, seed ^ 33);
      const edge = Math.min(fx, 1 - fx);
      const end = Math.min(fy, 1 - fy);
      const longNoise = noiseXY(u, v, 97, 3, fineSeed);
      const fineFiber = noiseXY(u, v, 257, 5, detailSeed);
      const grainWave = Math.sin(TAU * (u * 143 + noiseXY(u, v, 17, 2, fineSeed) * 0.75));
      const lengthGrain = (longNoise - 0.5) * 0.18 + grainWave * 0.026 + (fineFiber - 0.5) * 0.065;
      const crack = 1 - smooth(0.008, 0.024, Math.abs(fx - (0.26 + 0.1 * Math.sin(TAU * v * 2 + 0.4 * col))));
      const split = crack * smooth(0.35, 0.66, noiseXY(u, v, 17, 3, coarseSeed)) * 0.23;
      const face = smooth(0.012, 0.035, edge) * smooth(0.004, 0.013, end);
      const dirty = smooth(0.48, 0.75, broad + 0.15 * (medium - 0.5));
      let t = 0.34 + board * 0.23 + lengthGrain + (broad - 0.5) * 0.1 - split - dirty * 0.16;
      if (charred) {
        const charcoal = noiseXY(u, v, 37, 11, detailSeed);
        const charCrack =
          (1 - smooth(0.017, 0.05, Math.abs(Math.sin(TAU * (u * 41 + 0.22 * medium))))) *
          smooth(0.39, 0.64, charcoal);
        t -= smooth(0.36, 0.65, broad) * 0.16 + charCrack * 0.2;
        t += (charcoal - 0.5) * 0.1;
      }
      if (dampBoards) {
        t -= smooth(0.44, 0.69, broad) * 0.09;
      }
      t = mix(0.07 + medium * 0.08, t, face);
      color(out, t, grit * 0.42);
      if (whiteBoards) {
        tint(
          out,
          96 + board * 38 + lengthGrain * 90,
          80 + board * 32 + lengthGrain * 80,
          56 + board * 25 + lengthGrain * 68,
          face * 0.75,
        );
        const paint = smooth(0.31, 0.6, broad + 0.3 * (medium - 0.5) + grainWave * 0.065);
        tint(
          out,
          190 + fine * 25 - dirty * 30,
          190 + fine * 23 - dirty * 31,
          173 + fine * 20 - dirty * 31,
          paint * face * 0.93,
        );
      }
      if (dampBoards) {
        tint(out, 62, 75, 42, smooth(0.64, 0.78, broad) * 0.35);
      }
      const nailX = Math.min(Math.abs(fx - 0.19), Math.abs(fx - 0.81));
      const nailY = Math.min(Math.abs(fy - 0.023), Math.abs(fy - 0.977));
      const nail = 1 - smooth(0.013, 0.026, Math.sqrt(nailX * nailX + nailY * nailY * 16));
      tint(out, 41, 38, 30, nail * 0.8);
      return;
    }
    if (pattern === 'damaged-plaster') {
      color(out, 0.47 + broad * 0.19 + (medium - 0.5) * 0.15, grit * 0.65);
      if (exposed) {
        const peel = broad + 0.24 * (medium - 0.5);
        const bare = 1 - smooth(0.4, 0.47, peel);
        const y = v * 12;
        const row = Math.floor(y);
        const fy = fract(y);
        const x = u * 6 + (row % 2) * 0.5;
        const fx = fract(x);
        const brick = hash(Math.floor(x) % 6, row, seed ^ 73);
        const joint = 1 - smooth(0.025, 0.063, Math.min(fx, 1 - fx, fy, 1 - fy));
        const brickR = 125 + brick * 48 + grit;
        const brickG = 61 + brick * 32 + grit;
        const brickB = 39 + brick * 26 + grit;
        tint(out, mix(brickR, 153, joint), mix(brickG, 144, joint), mix(brickB, 121, joint), bare);
        const lip = (1 - smooth(0.006, 0.045, Math.abs(peel - 0.465))) * 0.19;
        tint(out, 236, 225, 203, lip);
      } else if (bunker) {
        const runs = noiseXY(u + 0.005 * (medium - 0.5), v, 43, 3, fineSeed);
        const thinRuns = noiseXY(u, v, 113, 5, detailSeed);
        const damp = smooth(0.37, 0.7, broad + 0.15 * (medium - 0.5));
        const drip = smooth(0.49, 0.74, runs * 0.57 + broad * 0.43);
        tint(out, 71 + medium * 20, 76 + medium * 20, 62 + medium * 17, damp * 0.37 + drip * 0.32);
        const hairline = smooth(0.63, 0.78, thinRuns) * drip;
        tint(out, 46, 54, 41, hairline * 0.46);
        tint(out, 76, 91, 51, smooth(0.67, 0.83, medium) * damp * 0.3);
        const panel = Math.min(fract(u * 2), 1 - fract(u * 2));
        tint(out, 67, 68, 62, (1 - smooth(0.007, 0.017, panel)) * 0.5);
      } else {
        const soot = smooth(0.39, 0.77, broad + 0.2 * (medium - 0.5));
        tint(out, 40, 38, 34, soot * 0.88);
        feature(u, v, 0);
        const cracks = (1 - smooth(0.006, 0.018, second - nearest)) * smooth(0.46, 0.63, medium);
        tint(out, 76, 68, 57, cracks * 0.47);
      }
      return;
    }
    if (pattern === 'sandbags') {
      const y = v * 4;
      const row = Math.floor(y);
      const fy = fract(y);
      const x = u * 3 + (row % 2) * 0.5;
      const col = Math.floor(x) % 3;
      const fx = fract(x);
      const bag = hash(col, row, seed ^ 61);
      const dx = (fx - 0.5) * 2;
      const dy = (fy - 0.5) * 2;
      const shape = Math.pow(Math.abs(dx), 4) + Math.pow(Math.abs(dy) * 1.07, 4);
      const face = 1 - smooth(0.69, 0.98, shape);
      const puff = 0.13 * (1 - dx * dx - dy * dy * 0.7);
      const shade = -dx * 0.04 - dy * 0.07;
      const weave = (Math.sin(TAU * u * 171) + Math.sin(TAU * v * 223)) * 0.011;
      const wrinkle = Math.sin(TAU * (fy * 8 + fx * 0.5)) * 0.025 * smooth(0.42, 0.9, Math.abs(dx));
      let t = 0.4 + bag * 0.13 + puff + shade + weave + wrinkle;
      if (id === 'wet-sandbags') {
        t -= smooth(0.41, 0.68, broad) * 0.17;
      }
      color(out, mix(0.14 + medium * 0.1, t, face), grit * 0.43);
      const seam = (1 - smooth(0.015, 0.043, Math.abs(shape - 0.61))) * face;
      const stitches = smooth(0.32, 0.52, Math.sin(TAU * (u * 51 + v * 43))) * seam;
      tint(out, 87, 73, 48, seam * 0.23 + stitches * 0.31);
      return;
    }
    // Military painted sheet metal: rust, scratches, oil and panel seams.
    let t = 0.42 + broad * 0.12 + (medium - 0.5) * 0.08;
    if (corrugated) {
      t += Math.sin(TAU * u * 18) * 0.16 + Math.sin(TAU * u * 36 + 0.5) * 0.035;
    }
    color(out, t, grit * 0.42);
    const corrode = smooth(olive ? 0.59 : 0.41, olive ? 0.71 : 0.65, broad + 0.23 * (medium - 0.5));
    tint(out, 127 + medium * 54, 62 + medium * 34, 31 + medium * 20, corrode * 0.85);
    if (olive) {
      const chip = smooth(0.64, 0.72, medium + 0.09 * Math.sin(TAU * u * 11));
      tint(out, 129 + fine * 32, 131 + fine * 29, 119 + fine * 25, chip * (1 - corrode * 0.5) * 0.75);
    }
    if (id === 'oil-stained-steel') {
      const oil = smooth(0.55, 0.63, broad + 0.08 * (medium - 0.5));
      tint(out, 25 + medium * 12, 30 + medium * 12, 28 + medium * 10, oil * 0.8);
    }
    const px = fract(u * 2);
    const py = fract(v * 2);
    const seam = Math.min(px, 1 - px, py, 1 - py);
    tint(out, 40, 39, 32, (1 - smooth(0.003, 0.011, seam)) * 0.8);
    const nx = Math.min(Math.abs(px - 0.065), Math.abs(px - 0.935));
    const ny = Math.min(Math.abs(py - 0.065), Math.abs(py - 0.935));
    const bolt = Math.sqrt(nx * nx + ny * ny);
    const ring = 1 - smooth(0.007, 0.013, Math.abs(bolt - 0.019));
    tint(out, 57, 52, 43, ring * 0.75);
    tint(out, 150, 145, 126, (1 - smooth(0.009, 0.015, bolt)) * 0.65);
    const scratch =
      (1 - smooth(0.002, 0.009, Math.abs(fract(u * 17) - (0.45 + 0.08 * Math.sin(TAU * v * 2))))) *
      smooth(0.6, 0.72, medium);
    tint(out, 156, 154, 135, scratch * 0.47);
  };
}
