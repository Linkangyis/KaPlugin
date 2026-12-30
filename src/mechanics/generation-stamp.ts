import type { Part } from '../core/types';
import { EditorError } from '../core/types';
import { normalizeProfile } from '../core/geometry';
import { generateSpurGear, type SpurGearParameters } from './gear-profile';
import type { ExternalSpurGear, GenerationStamp } from './model';

/** Deterministic JSON: retain all actual digits and array order; only -0 is canonicalized. */
export function stableGenerationJSON(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        throw new EditorError('INVALID_GENERATION_PAYLOAD', '生成摘要包含非有限数值');
      }
      return Object.is(v, -0) ? 0 : v;
    }
    if (v === null || typeof v === 'string' || typeof v === 'boolean') {
      return v;
    }
    if (Array.isArray(v)) {
      return v.map(canonical);
    }
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, child]) => [k, canonical(child)]),
      );
    }
    throw new EditorError('INVALID_GENERATION_PAYLOAD', '生成摘要仅接受明确的 JSON 数据');
  };
  return JSON.stringify(canonical(value));
}

async function sha256(serialized: string): Promise<string> {
  const bytes = new TextEncoder().encode(serialized);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

/** Snapshot contract uses a fixed outer key order, normalized material winding, and mm units. */
export async function geometryDigest(part: Pick<Part, 'outline' | 'holes' | 'thickness'>): Promise<string> {
  const profile = normalizeProfile(part);
  if (!Number.isFinite(part.thickness) || part.thickness <= 0) {
    throw new EditorError('INVALID_GENERATION_PAYLOAD', '生成摘要的真实板厚必须大于零');
  }
  const canonicalCoordinates = (ring: number[][]) =>
    ring.map((p) => p.map((n) => (Object.is(n, -0) ? 0 : n)));
  const payload = {
    digestVersion: 1,
    units: 'mm',
    outline: canonicalCoordinates(profile.outline),
    holes: profile.holes.map(canonicalCoordinates),
    thicknessMm: part.thickness,
  };
  return sha256(JSON.stringify(payload));
}

export async function recipeDigest(
  type: string,
  parameters: unknown,
  generatorVersion: string,
): Promise<string> {
  return sha256(stableGenerationJSON({ digestVersion: 1, type, parameters, generatorVersion }));
}

export async function stampGeneratedGear(part: Part, input: SpurGearParameters): Promise<GenerationStamp> {
  const generated = generateSpurGear(input);
  if (!sameGearOutline(part, generated)) {
    throw new EditorError('GENERATED_PROFILE_MISMATCH', '真实齿轮板件与配方生成的名义轮廓不一致', {
      partId: part.id,
    });
  }
  return {
    generatorVersion: generated.generatorVersion,
    geometryDigest: await geometryDigest(part),
    recipeDigest: await recipeDigest('external-spur', generated.parameters, generated.generatorVersion),
    attachment: 'parametric',
  };
}

export function sameGearOutline(
  part: Pick<Part, 'outline' | 'holes'>,
  generated: Pick<Part, 'outline' | 'holes'>,
): boolean {
  const actual = normalizeProfile(part);
  const nominal = normalizeProfile(generated);
  if (
    actual.outline.length !== nominal.outline.length ||
    actual.holes.length !== nominal.holes.length ||
    actual.holes.some((ring, i) => ring.length !== nominal.holes[i].length)
  ) {
    return false;
  }
  // Transcendental functions can differ by a few ulps between Node V8 and the
  // deployed WebView/Edge. This compares a regenerated NOMINAL curve only.
  // Saved actual geometry/recipe SHA checks remain bit-exact in assertGearGeneration.
  // Retain vertex/hole order and topology; never use the 0.01 mm manufacturing
  // chord tolerance to hide an edit. Even at large scales this bound is <=1e-10 mm.
  const rings = [actual.outline, ...actual.holes];
  const expected = [nominal.outline, ...nominal.holes];
  const scale = rings.reduce(
    (max, ring) => ring.reduce((value, [x, y]) => Math.max(value, Math.abs(x), Math.abs(y)), max),
    0,
  );
  const tolerance = Math.max(1e-12, Math.min(1e-10, scale * Number.EPSILON * 64));
  return rings.every((ring, i) =>
    ring.every(([x, y], j) => Math.hypot(x - expected[i][j][0], y - expected[i][j][1]) <= tolerance),
  );
}

/** A copied/imported digest is never trusted without regenerating the same recipe. */
export async function assertGearGeneration(part: Part, gear: ExternalSpurGear): Promise<void> {
  if (gear.generation.attachment === 'detached') {
    throw new EditorError('GENERATED_GEAR_DETACHED', '齿轮已解除参数关联，不能作为已验证的参数齿轮运行', {
      gearId: gear.id,
      partId: part.id,
    });
  }
  const generated = generateSpurGear(gear.parameters);
  if (gear.generation.generatorVersion !== generated.generatorVersion) {
    throw new EditorError('GENERATOR_VERSION_UNSUPPORTED', '齿轮生成器版本不受当前客户端支持', {
      gearId: gear.id,
      generatorVersion: gear.generation.generatorVersion,
    });
  }
  if (
    !sameGearOutline(part, generated) ||
    (await geometryDigest(part)) !== gear.generation.geometryDigest ||
    (await recipeDigest('external-spur', generated.parameters, generated.generatorVersion)) !==
      gear.generation.recipeDigest
  ) {
    throw new EditorError(
      'GENERATED_PROFILE_MISMATCH',
      '齿轮的配方、真实刀模或板厚与参数关联摘要不一致，请明确重新生成或解除关联',
      { gearId: gear.id, partId: part.id },
    );
  }
}
