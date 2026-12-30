/** G2 mathematical core only: standard unshifted planar gears, perfect no-slip
 * meshes and explicitly supported DOFs. No Parts are created or modified here.
 * Profiles, real board bearings/carriers, continuous material separation and
 * loaded dynamics must be validated separately before production approval.
 * Reference: https://khkgears.net/pdf/internal-tech.pdf (planet tooth conditions).
 */
export type G2KinematicsErrorCode =
  | 'invalid_parameter'
  | 'duplicate_id'
  | 'missing_drive'
  | 'multiple_drives'
  | 'underconstrained'
  | 'overconstrained'
  | 'fixed_drive_conflict'
  | 'phase_conflict'
  | 'planet_assembly_conflict'
  | 'unsupported_configuration'
  | 'travel_limit'
  | 'numeric_range';
export class G2KinematicsError extends Error {
  constructor(
    readonly code: G2KinematicsErrorCode,
    message: string,
    readonly entityIds: readonly string[] = [],
  ) {
    super(message);
    this.name = 'G2KinematicsError';
  }
}
export interface G2ExactRatio {
  numerator: string;
  denominator: string;
}
export type G2Vec3 = [number, number, number];
export interface G2PlanarFrame {
  centerWorldMm: G2Vec3;
  axisUnit: G2Vec3;
  zeroDirectionUnit: G2Vec3;
}
export interface G2Gear {
  id: string;
  teeth: number;
  moduleMm: number;
  pressureAngleDeg?: number;
  profileShift?: number;
  initialAngleRad?: number;
}
export interface G2AngularState {
  id: string;
  angleRad: number;
  angleDeltaRad: number;
  angularVelocityRadPerSec: number;
  rpm: number;
}
type Fraction = { n: bigint; d: bigint };
const TAU = 2 * Math.PI;
const ONE: Fraction = { n: 1n, d: 1n };
const ZERO: Fraction = { n: 0n, d: 1n };
const fail = (code: G2KinematicsErrorCode, text: string, ids: string[] = []): never => {
  throw new G2KinematicsError(code, text, ids);
};
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    fail('invalid_parameter', `${label} must be finite.`);
  }
};
const result = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    fail('numeric_range', `${label} is outside finite numeric range.`);
  }
  return value;
};
const abs = (n: bigint) => (n < 0n ? -n : n);
function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a || 1n;
}
function fraction(n: bigint, d = 1n): Fraction {
  if (!d) {
    fail('numeric_range', 'Zero rational denominator.');
  }
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const add = (a: Fraction, b: Fraction) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
const negate = (a: Fraction) => fraction(-a.n, a.d);
const subtract = (a: Fraction, b: Fraction) => add(a, negate(b));
const multiply = (a: Fraction, b: Fraction) => fraction(a.n * b.n, a.d * b.d);
const exact = (a: Fraction): G2ExactRatio => ({ numerator: String(a.n), denominator: String(a.d) });
const numeric = (a: Fraction) => result(Number(a.n) / Number(a.d), 'Exact gear ratio');
const parse = (a: G2ExactRatio): Fraction => fraction(BigInt(a.numerator), BigInt(a.denominator));
function repeat(ratios: Fraction[]): { inputTurns: string; inputAngleRad: number } {
  const turns = ratios.reduce((n, ratio) => (n / gcd(n, ratio.d)) * ratio.d, 1n);
  if (turns > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail(
      'numeric_range',
      'The exact labelled-body repeat period exceeds a safely representable number of input turns.',
    );
  }
  return { inputTurns: String(turns), inputAngleRad: result(Number(turns) * TAU, 'Repeat angle') };
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      immutable(child);
    }
    Object.freeze(value);
  }
  return value;
}
function idsUnique(ids: string[]) {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    fail('duplicate_id', 'Every mechanism entity needs a unique non-empty ID.', ids);
  }
}
function gear(input: G2Gear): Required<G2Gear> {
  if (!input || typeof input !== 'object') {
    fail('invalid_parameter', 'Gear parameters must be an object.');
  }
  const normalized = {
    ...input,
    pressureAngleDeg: input.pressureAngleDeg ?? 20,
    profileShift: input.profileShift ?? 0,
    initialAngleRad: input.initialAngleRad ?? 0,
  };
  for (const [name, value] of Object.entries(normalized)) {
    if (name !== 'id') {
      finite(value as number, name);
    }
  }
  if (
    !Number.isSafeInteger(normalized.teeth) ||
    normalized.teeth < 3 ||
    normalized.moduleMm <= 0 ||
    normalized.pressureAngleDeg < 14.5 ||
    normalized.pressureAngleDeg > 30
  ) {
    fail(
      'invalid_parameter',
      'Teeth must be safe integers >=3, module positive, and pressure angle within 14.5..30 degrees.',
      [input.id],
    );
  }
  if (normalized.profileShift !== 0) {
    fail('unsupported_configuration', 'This standard G2 core does not support profile-shifted geometry.', [
      input.id,
    ]);
  }
  return normalized;
}
function compatible(gears: Required<G2Gear>[]) {
  for (const g of gears) {
    for (const field of ['moduleMm', 'pressureAngleDeg'] as const) {
      if (
        Math.abs(g[field] - gears[0][field]) >
        32 * Number.EPSILON * Math.max(1, Math.abs(g[field]), Math.abs(gears[0][field]))
      ) {
        fail(
          'invalid_parameter',
          'All meshing gears must share the same module and pressure angle.',
          gears.map((g) => g.id),
        );
      }
    }
  }
}
const dot = (a: G2Vec3, b: G2Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: G2Vec3, b: G2Vec3): G2Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function frame(input?: G2PlanarFrame): G2PlanarFrame {
  const f = input ?? { centerWorldMm: [0, 0, 0], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] };
  for (const v of [f.centerWorldMm, f.axisUnit, f.zeroDirectionUnit]) {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) {
      fail('invalid_parameter', 'Frame vectors require exactly three finite values.');
    }
  }
  if (
    Math.abs(dot(f.axisUnit, f.axisUnit) - 1) > 1e-12 ||
    Math.abs(dot(f.zeroDirectionUnit, f.zeroDirectionUnit) - 1) > 1e-12 ||
    Math.abs(dot(f.axisUnit, f.zeroDirectionUnit)) > 1e-12
  ) {
    fail('invalid_parameter', 'Frame axis and zero direction must be perpendicular unit vectors.');
  }
  return {
    centerWorldMm: [...f.centerWorldMm],
    axisUnit: [...f.axisUnit],
    zeroDirectionUnit: [...f.zeroDirectionUnit],
  };
}
function polar(f: G2PlanarFrame, radius: number, angle: number): G2Vec3 {
  const y = cross(f.axisUnit, f.zeroDirectionUnit);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return f.centerWorldMm.map((p, i) =>
    result(p + radius * (c * f.zeroDirectionUnit[i] + s * y[i]), 'World centre'),
  ) as G2Vec3;
}
const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const phase = (z: number, a: number) => wrapped(z * wrapped(a));
function phaseEqual(value: number, wanted: number, label: string, ids: string[]) {
  if (Math.abs(wrapped(value - wanted)) > 1e-9) {
    fail('phase_conflict', label, ids);
  }
}
function angle(initial: number, delta: number): number {
  const value = result(initial + delta, 'Unwrapped angle');
  // Returning a pointer/slider to zero can leave an absolute sub-ULP residue.
  // Such a microscopic delta legitimately rounds to the stored phase. Keep
  // rejecting a meaningful increment lost against an enormous initial angle.
  if (Math.abs(delta) > 4 * Number.EPSILON && value === initial) {
    fail('numeric_range', 'The initial angle is too large to preserve this angle increment.');
  }
  return value;
}
function angular(
  g: { id: string; initialAngleRad: number },
  ratio: G2ExactRatio,
  input: number,
  omega: number,
): G2AngularState {
  const k = numeric(parse(ratio));
  const delta = result(k * input, 'Angle increment');
  const velocity = result(k * omega, 'Angular velocity');
  return {
    id: g.id,
    angleRad: angle(g.initialAngleRad, delta),
    angleDeltaRad: delta,
    angularVelocityRadPerSec: velocity,
    rpm: result((velocity * 60) / TAU, 'RPM'),
  };
}

export interface RackPinionDefinition {
  pinion: G2Gear;
  rackId: string;
  initialRackPositionMm: number;
  guideLimitsMm: [number, number];
  /** Determined from actual axis/contact/rack travel directions, never its name. */
  rotationToTranslationSign: 1 | -1;
  /** Optional declared pitch phase z*theta-sign*(2/m)*x, modulo 2pi. Geometry
   * adapters must also include their real tooth-zero/contact datum. */
  pitchPhaseRad?: number;
}
export interface CompiledRackPinion {
  kind: 'rack-pinion';
  model: 'ideal-kinematics';
  pinion: Required<G2Gear>;
  rackId: string;
  initialRackPositionMm: number;
  guideLimitsMm: [number, number];
  rotationToTranslationSign: 1 | -1;
  pitchRadiusMm: number;
  circularPitchMm: number;
  translationMmPerInputRad: number;
  pitchPhaseRad: number;
  fullPoseRepeatInputTurns: null;
  repeatReason: 'nonperiodic-linear-rack';
  scope: string;
}
export interface RackPinionSample {
  model: 'ideal-kinematics';
  pinion: G2AngularState;
  rackId: string;
  rackPositionMm: number;
  rackDisplacementMm: number;
  rackVelocityMmPerSec: number;
}
export function compileRackPinion(input: RackPinionDefinition): CompiledRackPinion {
  const p = gear(input.pinion);
  idsUnique([p.id, input.rackId]);
  finite(input.initialRackPositionMm, 'Rack position');
  if (
    !Array.isArray(input.guideLimitsMm) ||
    input.guideLimitsMm.length !== 2 ||
    !input.guideLimitsMm.every(Number.isFinite) ||
    input.guideLimitsMm[0] >= input.guideLimitsMm[1]
  ) {
    fail('invalid_parameter', 'Rack guide limits need a strictly increasing finite pair.');
  }
  if (input.rotationToTranslationSign !== 1 && input.rotationToTranslationSign !== -1) {
    fail('invalid_parameter', 'Rack travel sign must be explicitly +1 or -1.');
  }
  if (
    input.initialRackPositionMm < input.guideLimitsMm[0] ||
    input.initialRackPositionMm > input.guideLimitsMm[1]
  ) {
    fail('travel_limit', 'Initial rack lies outside its actual guide limits.', [input.rackId]);
  }
  const r = result((p.moduleMm * p.teeth) / 2, 'Pitch radius');
  const wanted =
    phase(p.teeth, p.initialAngleRad) -
    (input.rotationToTranslationSign * 2 * input.initialRackPositionMm) / p.moduleMm;
  if (input.pitchPhaseRad !== undefined) {
    finite(input.pitchPhaseRad, 'Pitch phase');
    phaseEqual(
      wanted,
      input.pitchPhaseRad,
      'Declared rack/pinion pitch phase conflicts with its initial pose.',
      [p.id, input.rackId],
    );
  }
  return immutable({
    kind: 'rack-pinion',
    model: 'ideal-kinematics',
    pinion: p,
    rackId: input.rackId,
    initialRackPositionMm: input.initialRackPositionMm,
    guideLimitsMm: [...input.guideLimitsMm] as [number, number],
    rotationToTranslationSign: input.rotationToTranslationSign,
    pitchRadiusMm: r,
    circularPitchMm: result(Math.PI * p.moduleMm, 'Rack pitch'),
    translationMmPerInputRad: input.rotationToTranslationSign * r,
    pitchPhaseRad: wrapped(wanted),
    fullPoseRepeatInputTurns: null,
    repeatReason: 'nonperiodic-linear-rack',
    scope:
      'Ideal angle-to-mm mapping with finite real-guide limits; no nonzero full-board repeating rack cycle, material-contact or loaded-dynamics certification.',
  });
}
export function certifyRackPinionRange(
  compiled: CompiledRackPinion,
  fromRad: number,
  toRad: number,
): { status: 'passed' | 'failed'; boundedPositionMm: [number, number] } {
  finite(fromRad, 'Input range');
  finite(toRad, 'Input range');
  const a = result(
    compiled.initialRackPositionMm + compiled.translationMmPerInputRad * fromRad,
    'Rack range',
  );
  const b = result(compiled.initialRackPositionMm + compiled.translationMmPerInputRad * toRad, 'Rack range');
  const boundedPositionMm: [number, number] = [Math.min(a, b), Math.max(a, b)];
  return {
    status:
      boundedPositionMm[0] >= compiled.guideLimitsMm[0] && boundedPositionMm[1] <= compiled.guideLimitsMm[1]
        ? 'passed'
        : 'failed',
    boundedPositionMm,
  };
}
export function sampleRackPinion(
  compiled: CompiledRackPinion,
  inputAngleDeltaRad: number,
  inputAngularVelocityRadPerSec = 0,
): RackPinionSample {
  finite(inputAngleDeltaRad, 'Input angle');
  finite(inputAngularVelocityRadPerSec, 'Input velocity');
  const displacement = result(compiled.translationMmPerInputRad * inputAngleDeltaRad, 'Rack displacement');
  const position = result(compiled.initialRackPositionMm + displacement, 'Rack position');
  if (position < compiled.guideLimitsMm[0] || position > compiled.guideLimitsMm[1]) {
    fail('travel_limit', 'Rack position exceeds the explicit finite guide.', [compiled.rackId]);
  }
  return {
    model: 'ideal-kinematics',
    pinion: angular(compiled.pinion, exact(ONE), inputAngleDeltaRad, inputAngularVelocityRadPerSec),
    rackId: compiled.rackId,
    rackPositionMm: position,
    rackDisplacementMm: displacement,
    rackVelocityMmPerSec: result(
      compiled.translationMmPerInputRad * inputAngularVelocityRadPerSec,
      'Rack velocity',
    ),
  };
}

export interface InternalGearPairDefinition {
  pinion: G2Gear;
  ring: G2Gear;
  drive: 'pinion' | 'ring';
  centerAngleRad?: number;
  frame?: G2PlanarFrame;
}
export interface CompiledInternalGearPair {
  kind: 'fixed-centre-internal-pair';
  model: 'ideal-kinematics';
  pinion: Required<G2Gear>;
  ring: Required<G2Gear>;
  drive: 'pinion' | 'ring';
  ratiosToInput: { pinion: G2ExactRatio; ring: G2ExactRatio };
  centerDistanceMm: number;
  centerAngleRad: number;
  frame: G2PlanarFrame;
  fullPoseRepeatInputTurns: string;
  fullPoseRepeatInputAngleRad: number;
  scope: string;
}
export function compileInternalGearPair(input: InternalGearPairDefinition): CompiledInternalGearPair {
  const p = gear(input.pinion);
  const r = gear(input.ring);
  const f = frame(input.frame);
  const beta = input.centerAngleRad ?? 0;
  idsUnique([p.id, r.id]);
  compatible([p, r]);
  finite(beta, 'Centre angle');
  if (r.teeth <= p.teeth) {
    fail('invalid_parameter', 'Internal ring must have more teeth than its mating external pinion.', [
      p.id,
      r.id,
    ]);
  }
  if (input.drive !== 'pinion' && input.drive !== 'ring') {
    fail('missing_drive', 'Internal pair needs one explicit pinion/ring input.');
  }
  // Both zero angles point a material tooth tip along local +X. The planet/pinion
  // is on the ring-centre-to-pinion line beta, not a fictitious outside gear axis.
  phaseEqual(
    phase(r.teeth, r.initialAngleRad) - phase(p.teeth, p.initialAngleRad) - phase(r.teeth - p.teeth, beta),
    Math.PI,
    'The actual initial internal tooth phases do not mesh.',
    [p.id, r.id],
  );
  const kp = input.drive === 'pinion' ? ONE : fraction(BigInt(r.teeth), BigInt(p.teeth));
  const kr = input.drive === 'ring' ? ONE : fraction(BigInt(p.teeth), BigInt(r.teeth));
  const period = repeat([kp, kr]);
  return immutable({
    kind: 'fixed-centre-internal-pair',
    model: 'ideal-kinematics',
    pinion: p,
    ring: r,
    drive: input.drive,
    ratiosToInput: { pinion: exact(kp), ring: exact(kr) },
    centerDistanceMm: result(((r.teeth - p.teeth) * r.moduleMm) / 2, 'Internal centre distance'),
    centerAngleRad: beta,
    frame: f,
    fullPoseRepeatInputTurns: period.inputTurns,
    fullPoseRepeatInputAngleRad: period.inputAngleRad,
    scope:
      'Fixed parallel axes, same-direction standard internal mesh; does not describe a moving carrier or certify real tooth interference, holes, bearing construction or load.',
  });
}
export function sampleInternalGearPair(
  compiled: CompiledInternalGearPair,
  inputAngleDeltaRad: number,
  inputAngularVelocityRadPerSec = 0,
) {
  finite(inputAngleDeltaRad, 'Input angle');
  finite(inputAngularVelocityRadPerSec, 'Input velocity');
  return {
    model: 'ideal-kinematics' as const,
    pinion: angular(
      compiled.pinion,
      compiled.ratiosToInput.pinion,
      inputAngleDeltaRad,
      inputAngularVelocityRadPerSec,
    ),
    ring: angular(
      compiled.ring,
      compiled.ratiosToInput.ring,
      inputAngleDeltaRad,
      inputAngularVelocityRadPerSec,
    ),
    pinionCenterWorldMm: polar(compiled.frame, compiled.centerDistanceMm, wrapped(compiled.centerAngleRad)),
    ringCenterWorldMm: [...compiled.frame.centerWorldMm] as G2Vec3,
  };
}

export type PlanetaryMember = 'sun' | 'ring' | 'carrier';
export interface StandardPlanetaryDefinition {
  sun: G2Gear;
  ring: G2Gear;
  planet: Omit<G2Gear, 'id' | 'initialAngleRad'>;
  carrier: { id: string; initialAngleRad?: number; orbitPhaseRad?: number };
  /** One distinct record per real planet plate/shaft body. Missing angle proposes
   * its nominal design orientation; an existing Part must supply its actual angle. */
  planets: readonly { id: string; initialAngleRad?: number }[];
  fixedMembers: readonly PlanetaryMember[];
  drives: readonly { id: string; member: PlanetaryMember }[];
  frame?: G2PlanarFrame;
}
export interface CompiledStandardPlanetary {
  kind: 'standard-coaxial-planetary';
  model: 'ideal-kinematics';
  sun: Required<G2Gear>;
  ring: Required<G2Gear>;
  planet: Required<Omit<G2Gear, 'id' | 'initialAngleRad'>>;
  carrier: { id: string; initialAngleRad: number; orbitPhaseRad: number };
  planets: readonly { id: string; initialAngleRad: number; orbitOffsetRad: number }[];
  fixedMember: PlanetaryMember;
  drive: { id: string; member: PlanetaryMember };
  degreesOfFreedomBeforeDrive: 1;
  ratiosToInput: {
    sun: G2ExactRatio;
    ring: G2ExactRatio;
    carrier: G2ExactRatio;
    planetAbsolute: G2ExactRatio;
    planetRelativeToCarrier: G2ExactRatio;
  };
  frame: G2PlanarFrame;
  orbitRadiusMm: number;
  adjacentPlanetCenterDistanceMm: number | null;
  nominalAdjacentTipEnvelopeGapMm: number | null;
  fullPoseRepeatInputTurns: string;
  fullPoseRepeatInputAngleRad: number;
  scope: string;
}
export interface PlanetarySample {
  model: 'ideal-kinematics';
  inputAngleDeltaRad: number;
  sun: G2AngularState;
  ring: G2AngularState;
  carrier: G2AngularState;
  planets: (G2AngularState & {
    orbitAngleRad: number;
    orbitAngleDeltaRad: number;
    relativeSpinAngleDeltaRad: number;
    relativeAngularVelocityRadPerSec: number;
    centerWorldMm: G2Vec3;
    centerVelocityWorldMmPerSec: G2Vec3;
  })[];
  carrierCenterWorldMm: G2Vec3;
  axisUnit: G2Vec3;
}
export function compileStandardPlanetary(input: StandardPlanetaryDefinition): CompiledStandardPlanetary {
  if (!input || !input.carrier || !Array.isArray(input.drives) || !Array.isArray(input.fixedMembers)) {
    fail('invalid_parameter', 'Planetary carrier, fixed-member array and drive array must be explicit.');
  }
  const s = gear(input.sun);
  const r = gear(input.ring);
  const pp = gear({ ...input.planet, id: '__planet_parameters__' });
  const f = frame(input.frame);
  const c = {
    id: input.carrier.id,
    initialAngleRad: input.carrier.initialAngleRad ?? 0,
    orbitPhaseRad: input.carrier.orbitPhaseRad ?? 0,
  };
  finite(c.initialAngleRad, 'Carrier angle');
  finite(c.orbitPhaseRad, 'Carrier pin phase');
  if (!Array.isArray(input.planets) || !input.planets.length) {
    fail('invalid_parameter', 'A planetary set requires at least one real identified planet.');
  }
  idsUnique([s.id, r.id, c.id, ...input.planets.map((p) => p.id), ...input.drives.map((d) => d.id)]);
  compatible([s, r, pp]);
  if (BigInt(r.teeth) !== BigInt(s.teeth) + 2n * BigInt(pp.teeth)) {
    fail(
      'planet_assembly_conflict',
      'Unshifted common-centre geometry requires ring teeth = sun teeth + 2*planet teeth.',
    );
  }
  const count = input.planets.length;
  if ((BigInt(s.teeth) + BigInt(r.teeth)) % BigInt(count)) {
    fail(
      'planet_assembly_conflict',
      'Equally spaced planets require (sun teeth + ring teeth)/planet count to be an integer.',
    );
  }
  const members: PlanetaryMember[] = ['sun', 'ring', 'carrier'];
  if (
    !Array.isArray(input.fixedMembers) ||
    input.fixedMembers.some((m) => !members.includes(m)) ||
    new Set(input.fixedMembers).size !== input.fixedMembers.length
  ) {
    fail('invalid_parameter', 'Fixed members must be distinct sun/ring/carrier declarations.');
  }
  if (!input.drives.length) {
    fail('missing_drive', 'A planetary set needs one explicit independent drive.');
  }
  if (input.drives.length !== 1) {
    fail(
      'multiple_drives',
      'This G2 stage supports one independent input with one fixed member; two-input differential motion is explicitly unsupported.',
    );
  }
  const drive = { ...input.drives[0] };
  if (!members.includes(drive.member)) {
    fail('invalid_parameter', 'Drive member must be sun/ring/carrier.');
  }
  if (input.fixedMembers.length === 0) {
    fail(
      'underconstrained',
      'A free sun/ring/carrier set has two DOFs; one drive without an explicitly fixed member does not determine its motion.',
    );
  }
  if (input.fixedMembers.length > 1) {
    fail(
      'overconstrained',
      'Fixing two members removes the remaining moving DOF; a nontrivial input cannot be solved.',
    );
  }
  const fixed = input.fixedMembers[0];
  if (drive.member === fixed) {
    fail('fixed_drive_conflict', 'The independent drive cannot be the fixed member.');
  }
  const S = BigInt(s.teeth);
  const R = BigInt(r.teeth);
  const P = BigInt(pp.teeth);
  const sum = S + R;
  let ks: Fraction;
  let kr: Fraction;
  let kc: Fraction;
  if (fixed === 'ring') {
    kr = ZERO;
    ks = drive.member === 'sun' ? ONE : fraction(sum, S);
    kc = drive.member === 'carrier' ? ONE : fraction(S, sum);
  } else if (fixed === 'sun') {
    ks = ZERO;
    kr = drive.member === 'ring' ? ONE : fraction(sum, R);
    kc = drive.member === 'carrier' ? ONE : fraction(R, sum);
  } else {
    kc = ZERO;
    ks = drive.member === 'sun' ? ONE : fraction(-R, S);
    kr = drive.member === 'ring' ? ONE : fraction(-S, R);
  }
  const kRelative = multiply(fraction(-S, P), subtract(ks, kc));
  const kp = add(kc, kRelative);
  const period = repeat([ks, kr, kc, kp]);
  const planets = input.planets.map((p, index) => {
    const offset = result(c.orbitPhaseRad + (index * TAU) / count, 'Carrier pin offset');
    const beta = wrapped(c.initialAngleRad) + wrapped(offset);
    result(c.initialAngleRad + offset, 'Initial orbit angle');
    // External tip/gap phase uses (P+1)*pi; internal tip/gap phase uses pi.
    const proposed =
      (((pp.teeth + 1) % 2) * Math.PI +
        (s.teeth + pp.teeth) * wrapped(beta) -
        s.teeth * wrapped(s.initialAngleRad)) /
      pp.teeth;
    const initialAngleRad = p.initialAngleRad ?? proposed;
    finite(initialAngleRad, 'Planet initial angle');
    phaseEqual(
      phase(s.teeth, s.initialAngleRad) + phase(pp.teeth, initialAngleRad) - phase(s.teeth + pp.teeth, beta),
      ((pp.teeth + 1) % 2) * Math.PI,
      'A real planet initial phase conflicts with its external sun mesh.',
      [s.id, p.id],
    );
    phaseEqual(
      phase(r.teeth, r.initialAngleRad) - phase(pp.teeth, initialAngleRad) - phase(r.teeth - pp.teeth, beta),
      Math.PI,
      'A real planet initial phase conflicts with its internal ring mesh.',
      [r.id, p.id],
    );
    return { id: p.id, initialAngleRad, orbitOffsetRad: offset };
  });
  const radius = result((s.moduleMm * (s.teeth + pp.teeth)) / 2, 'Planet orbit radius');
  const neighbor = count > 1 ? result(2 * radius * Math.sin(Math.PI / count), 'Planet spacing') : null;
  return immutable({
    kind: 'standard-coaxial-planetary',
    model: 'ideal-kinematics',
    sun: s,
    ring: r,
    planet: {
      teeth: pp.teeth,
      moduleMm: pp.moduleMm,
      pressureAngleDeg: pp.pressureAngleDeg,
      profileShift: 0,
    },
    carrier: c,
    planets,
    fixedMember: fixed,
    drive,
    degreesOfFreedomBeforeDrive: 1,
    ratiosToInput: {
      sun: exact(ks),
      ring: exact(kr),
      carrier: exact(kc),
      planetAbsolute: exact(kp),
      planetRelativeToCarrier: exact(kRelative),
    },
    frame: f,
    orbitRadiusMm: radius,
    adjacentPlanetCenterDistanceMm: neighbor,
    nominalAdjacentTipEnvelopeGapMm: neighbor === null ? null : neighbor - pp.moduleMm * (pp.teeth + 2),
    fullPoseRepeatInputTurns: period.inputTurns,
    fullPoseRepeatInputAngleRad: period.inputAngleRad,
    scope:
      'Ideal standard unshifted coaxial sun/ring/carrier with exactly one fixed member and one independent input. Every labelled planet centre and absolute spin, carrier and central member returns at the exact repeat; no tooth-symmetry substitution. Two-input differentials, compound planets, eccentric/nonparallel axes, backlash/load/contact and actual board/carrier production proof remain unsupported.',
  });
}
export function sampleStandardPlanetary(
  compiled: CompiledStandardPlanetary,
  inputAngleDeltaRad: number,
  inputAngularVelocityRadPerSec = 0,
): PlanetarySample {
  finite(inputAngleDeltaRad, 'Input angle');
  finite(inputAngularVelocityRadPerSec, 'Input velocity');
  const s = angular(
    compiled.sun,
    compiled.ratiosToInput.sun,
    inputAngleDeltaRad,
    inputAngularVelocityRadPerSec,
  );
  const r = angular(
    compiled.ring,
    compiled.ratiosToInput.ring,
    inputAngleDeltaRad,
    inputAngularVelocityRadPerSec,
  );
  const c = angular(
    compiled.carrier,
    compiled.ratiosToInput.carrier,
    inputAngleDeltaRad,
    inputAngularVelocityRadPerSec,
  );
  const y = cross(compiled.frame.axisUnit, compiled.frame.zeroDirectionUnit);
  const relative = numeric(parse(compiled.ratiosToInput.planetRelativeToCarrier));
  const planets = compiled.planets.map((planet) => {
    const spin = angular(
      planet,
      compiled.ratiosToInput.planetAbsolute,
      inputAngleDeltaRad,
      inputAngularVelocityRadPerSec,
    );
    const orbit =
      wrapped(compiled.carrier.initialAngleRad) + wrapped(planet.orbitOffsetRad) + c.angleDeltaRad;
    const velocity = compiled.frame.zeroDirectionUnit.map((x, i) =>
      result(
        compiled.orbitRadiusMm * c.angularVelocityRadPerSec * (-Math.sin(orbit) * x + Math.cos(orbit) * y[i]),
        'Planet centre velocity',
      ),
    ) as G2Vec3;
    return {
      ...spin,
      orbitAngleRad: angle(compiled.carrier.initialAngleRad + planet.orbitOffsetRad, c.angleDeltaRad),
      orbitAngleDeltaRad: c.angleDeltaRad,
      relativeSpinAngleDeltaRad: result(relative * inputAngleDeltaRad, 'Relative planet spin'),
      relativeAngularVelocityRadPerSec: result(
        relative * inputAngularVelocityRadPerSec,
        'Relative planet speed',
      ),
      centerWorldMm: polar(compiled.frame, compiled.orbitRadiusMm, orbit),
      centerVelocityWorldMmPerSec: velocity,
    };
  });
  return {
    model: 'ideal-kinematics',
    inputAngleDeltaRad,
    sun: s,
    ring: r,
    carrier: c,
    planets,
    carrierCenterWorldMm: [...compiled.frame.centerWorldMm],
    axisUnit: [...compiled.frame.axisUnit],
  };
}
