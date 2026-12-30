import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattlefieldSampler } from '../src/materials/battlefield-patterns';
import { BATTLEFIELD_MATERIAL_PRESETS } from '../src/materials/battlefield-presets';

test('battlefield textures are deterministic and tile seamlessly across negative UVs', () => {
  const a = new Float64Array(3);
  const b = new Float64Array(3);
  for (const preset of BATTLEFIELD_MATERIAL_PRESETS) {
    const sample = createBattlefieldSampler(preset)!;
    const independent = createBattlefieldSampler(preset)!;
    assert.ok(sample, preset.id);
    for (let i = 0; i < 61; i++) {
      const u = (i * 0.73193) % 1;
      const v = (i * 0.29371 + 0.147) % 1;
      sample(u, v, a);
      independent(u, v, b);
      assert.deepEqual(a, b, `${preset.id}: deterministic initialization`);
      sample(u - 3, v + 2, b);
      for (let c = 0; c < 3; c++) {
        assert.ok(Number.isFinite(a[c]) && a[c] >= 0 && a[c] <= 255, `${preset.id}: finite RGB`);
        assert.ok(Math.abs(a[c] - b[c]) < 1e-7, `${preset.id}: wrapping RGB channel ${c}`);
      }
      // Exact wrapping alone would allow a visible discontinuity at the join.
      sample(-1e-9, v, a);
      sample(1e-9, v, b);
      assert.ok(
        a.every((value, c) => Math.abs(value - b[c]) < 0.01),
        `${preset.id}: horizontal seam at ${v}`,
      );
      sample(u, -1e-9, a);
      sample(u, 1e-9, b);
      assert.ok(
        a.every((value, c) => Math.abs(value - b[c]) < 0.01),
        `${preset.id}: vertical seam at ${u}`,
      );
    }
  }
  assert.equal(
    createBattlefieldSampler({ id: 'oak', pattern: 'wood', seed: 1, colors: ['#000', '#888', '#fff'] }),
    null,
  );
});

test('all scenery materials have unique structured surfaces at print and preview coordinates', () => {
  const out = new Float64Array(3);
  const signatures = new Set<string>();
  for (const preset of BATTLEFIELD_MATERIAL_PRESETS) {
    const sample = createBattlefieldSampler(preset)!;
    let sum = 0;
    let sumSquares = 0;
    let min = 255;
    let max = 0;
    const marks: number[] = [];
    for (let y = 0; y < 41; y++) {
      for (let x = 0; x < 43; x++) {
        sample((x + 0.37) / 43, (y + 0.61) / 41, out);
        const gray = out[0] * 0.2126 + out[1] * 0.7152 + out[2] * 0.0722;
        sum += gray;
        sumSquares += gray * gray;
        min = Math.min(min, gray);
        max = Math.max(max, gray);
        if (y === 17 && x % 4 === 0) {
          marks.push(Math.round(gray * 100));
        }
      }
    }
    const count = 41 * 43;
    const variance = sumSquares / count - (sum / count) ** 2;
    assert.ok(variance > 4 && max - min > 12, `${preset.id}: visible multi-scale structure`);
    const signature = marks.join(',');
    assert.ok(!signatures.has(signature), `${preset.id}: unique surface`);
    signatures.add(signature);
    // A larger raster evaluates exactly the same physical UV; there is no low-res bitmap upscale.
    sample(217 / 4096, 961 / 4096, out);
    const expected = Array.from(out);
    sample(217 / 4 / 1024, 961 / 4 / 1024, out);
    assert.deepEqual(Array.from(out), expected, preset.id);
  }
});

test('track materials have two continuous wheel or tread impressions, not random mottling', () => {
  const out = new Float64Array(3);
  for (const id of ['tank-track-mud', 'wheel-rut-earth']) {
    const preset = BATTLEFIELD_MATERIAL_PRESETS.find((p) => p.id === id)!;
    const sample = createBattlefieldSampler(preset)!;
    let tracks = 0;
    let between = 0;
    for (let i = 0; i < 128; i++) {
      const v = (i + 0.5) / 128;
      const bend = 0.014 * Math.sin(2 * Math.PI * v);
      sample(0.255 + bend, v, out);
      tracks += (out[0] + out[1] + out[2]) / 3;
      sample(0.745 + bend, v, out);
      tracks += (out[0] + out[1] + out[2]) / 3;
      sample(0.5, v, out);
      between += (out[0] + out[1] + out[2]) / 3;
    }
    assert.ok(between / 128 - tracks / 256 > 12, `${id}: dark paired ruts remain legible`);
  }
});
