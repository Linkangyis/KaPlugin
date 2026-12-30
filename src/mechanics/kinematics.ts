/**
 * Deterministic, ideal kinematics. Angles are radians and lengths are millimetres.
 *
 * These functions solve declared degrees of freedom, not contact forces. They
 * neither create physical parts nor establish that a shaft, mesh or bearing is
 * manufacturable. The editor must bind every DOF to its existing board Parts and
 * validate those Parts separately. A shaft ID means an explicitly rigid coupling;
 * names, notes and mere geometric proximity never couple two rotations.
 */

export interface KinematicShaft {
  id: string;
  initialAngleRad?: number;
}

export interface KinematicGear {
  id: string;
  shaftId: string;
  teeth: number;
  /** Fixed angular orientation relative to the explicitly coupled shaft. */
  phaseRad?: number;
}

export interface ExternalGearMesh {
  id: string;
  type: 'external';
  gearAId: string;
  gearBId: string;
  /**
   * Optional tooth-phase sum zA * angleA + zB * angleB, modulo 2π.
   * Omission preserves the supplied initial shaft and gear phases. This is a
   * kinematic phase constraint; tooth clearance still requires geometry checking.
   */
  phaseSumRad?: number;
}

export interface KinematicDrive {
  id: string;
  shaftId: string;
  angularVelocityRadPerSec: number;
}

export interface GearTrainDefinition {
  shafts: readonly KinematicShaft[];
  gears: readonly KinematicGear[];
  meshes: readonly ExternalGearMesh[];
  /** One independent input per train. Separate trains compile independently. */
  drives: readonly KinematicDrive[];
}

export type GearKinematicsErrorCode =
  | 'invalid_parameter'
  | 'duplicate_id'
  | 'missing_reference'
  | 'unsupported_mesh'
  | 'missing_drive'
  | 'multiple_drives'
  | 'unconnected_shaft'
  | 'ratio_loop_conflict'
  | 'phase_conflict'
  | 'numeric_range';

export class GearKinematicsError extends Error {
  constructor(
    public readonly code: GearKinematicsErrorCode,
    message: string,
    public readonly entityIds: readonly string[] = [],
  ) {
    super(message);
    this.name = 'GearKinematicsError';
  }
}

/** String integers keep exact ratios serializable through MCP and saved reports. */
export interface ExactRatio {
  numerator: string;
  denominator: string;
}

export interface CompiledShaft {
  id: string;
  initialAngleRad: number;
  ratioToInput: number;
  exactRatioToInput: ExactRatio;
}

export interface CompiledGear extends KinematicGear {
  phaseRad: number;
}

export interface CompiledExternalMesh extends ExternalGearMesh {
  /** The unwrapped sum selected by the declared initial pose. */
  phaseSumRad: number;
}

export interface CompiledGearTrain {
  kind: 'fixed-centre-external-gear-train';
  model: 'ideal-kinematics';
  drive: Readonly<KinematicDrive>;
  shafts: readonly Readonly<CompiledShaft>[];
  gears: readonly Readonly<CompiledGear>[];
  meshes: readonly Readonly<CompiledExternalMesh>[];
  /**
   * Exact input revolutions for every shaft to return to its full angular pose.
   * Includes shaft/hub/crank asymmetry, rather than assuming only tooth symmetry.
   * This is a complete-repeat interval, not a collision or physical-test result.
   */
  fullPoseRepeatInputTurns: string;
  fullPoseRepeatInputAngleRad: number;
}

export interface ShaftSample {
  id: string;
  angleRad: number;
  angularVelocityRadPerSec: number;
  rpm: number;
}

export interface GearSample extends ShaftSample {
  shaftId: string;
  teeth: number;
}

export interface GearTrainSample {
  model: 'ideal-kinematics';
  timeSec: number;
  inputAngleDeltaRad: number;
  shafts: ShaftSample[];
  gears: GearSample[];
}

interface Fraction {
  numerator: bigint;
  denominator: bigint;
}
interface MeshEdge {
  destination: string;
  ratio: Fraction;
  meshId: string;
}

const TAU = 2 * Math.PI;
const PHASE_TOLERANCE_RAD = 1e-9;

function fail(code: GearKinematicsErrorCode, message: string, ...ids: string[]): never {
  throw new GearKinematicsError(code, message, ids);
}

function requireId(id: string, kind: string): void {
  if (typeof id !== 'string' || id.trim().length === 0) {
    fail('invalid_parameter', `${kind} must have a non-empty stable ID.`);
  }
}

function requireFinite(value: number, label: string, id?: string): void {
  if (!Number.isFinite(value)) {
    fail('invalid_parameter', `${label} must be finite.`, ...(id ? [id] : []));
  }
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a;
}

function fraction(numerator: bigint, denominator: bigint): Fraction {
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function multiply(a: Fraction, b: Fraction): Fraction {
  // Cross-cancel first so large compound trains need not multiply unreduced terms.
  const left = gcd(a.numerator, b.denominator);
  const right = gcd(b.numerator, a.denominator);
  return fraction(
    (a.numerator / left) * (b.numerator / right),
    (a.denominator / right) * (b.denominator / left),
  );
}

function equalRatio(a: Fraction, b: Fraction): boolean {
  return a.numerator === b.numerator && a.denominator === b.denominator;
}

function ratioAsNumber(value: Fraction): number {
  // Keep the leading bits of each term separately. A long compound path can
  // have enormous reduced integers and still have a small, usable overall ratio.
  const absoluteNumerator = value.numerator < 0n ? -value.numerator : value.numerator;
  const numeratorShift = Math.max(0, absoluteNumerator.toString(2).length - 53);
  const denominatorShift = Math.max(0, value.denominator.toString(2).length - 53);
  const magnitude =
    (Number(absoluteNumerator >> BigInt(numeratorShift)) /
      Number(value.denominator >> BigInt(denominatorShift))) *
    2 ** (numeratorShift - denominatorShift);
  return value.numerator < 0n ? -magnitude : magnitude;
}

function uniqueMap<T extends { id: string }>(items: readonly T[], kind: string): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of items) {
    requireId(item.id, kind);
    if (result.has(item.id)) {
      fail('duplicate_id', `Duplicate ${kind} ID: ${item.id}.`, item.id);
    }
    result.set(item.id, item);
  }
  return result;
}

function wrapSignedAngle(angle: number): number {
  const wrapped = angle % TAU;
  return wrapped > Math.PI ? wrapped - TAU : wrapped < -Math.PI ? wrapped + TAU : wrapped;
}

function finiteResult(value: number, label: string, ids: readonly string[] = []): number {
  if (!Number.isFinite(value)) {
    throw new GearKinematicsError('numeric_range', `${label} exceeded the numeric range.`, ids);
  }
  return value;
}

/**
 * Compile one connected fixed-centre external train with exactly one input.
 * Propagation uses exact integer ratios; a locked/inconsistent cycle is rejected
 * even with a zero-speed drive. Future carrier/rack constraints require their own
 * equation solver and cannot accidentally enter this fixed-centre contract.
 */
export function compileGearTrain(definition: GearTrainDefinition): CompiledGearTrain {
  const shaftMap = uniqueMap(definition.shafts, 'shaft');
  const gearMap = uniqueMap(definition.gears, 'gear');
  uniqueMap(definition.meshes, 'mesh');
  uniqueMap(definition.drives, 'drive');
  if (shaftMap.size === 0) {
    fail('invalid_parameter', 'A gear train requires at least one shaft.');
  }

  for (const shaft of shaftMap.values()) {
    requireFinite(shaft.initialAngleRad ?? 0, 'Shaft initial angle', shaft.id);
  }
  for (const gear of gearMap.values()) {
    if (!shaftMap.has(gear.shaftId)) {
      fail('missing_reference', `Gear ${gear.id} refers to a missing shaft.`, gear.id, gear.shaftId);
    }
    if (!Number.isSafeInteger(gear.teeth) || gear.teeth < 3) {
      fail('invalid_parameter', `Gear ${gear.id} teeth must be a safe integer of at least 3.`, gear.id);
    }
    requireFinite(gear.phaseRad ?? 0, 'Gear phase', gear.id);
  }

  const edges = new Map<string, MeshEdge[]>([...shaftMap.keys()].map((id) => [id, []]));
  const compiledMeshes: CompiledExternalMesh[] = [];
  for (const mesh of definition.meshes) {
    if (mesh.type !== 'external') {
      fail('unsupported_mesh', 'This solver accepts fixed-centre external meshes only.', mesh.id);
    }
    const a = gearMap.get(mesh.gearAId);
    const b = gearMap.get(mesh.gearBId);
    if (!a || !b) {
      fail(
        'missing_reference',
        `Mesh ${mesh.id} refers to a missing gear.`,
        mesh.id,
        ...(!a ? [mesh.gearAId] : []),
        ...(!b ? [mesh.gearBId] : []),
      );
    }
    if (a.id === b.id || a.shaftId === b.shaftId) {
      fail(
        'ratio_loop_conflict',
        `External mesh ${mesh.id} cannot join gears fixed to the same shaft.`,
        mesh.id,
        a.id,
        b.id,
      );
    }
    const angleA = (shaftMap.get(a.shaftId)!.initialAngleRad ?? 0) + (a.phaseRad ?? 0);
    const angleB = (shaftMap.get(b.shaftId)!.initialAngleRad ?? 0) + (b.phaseRad ?? 0);
    const referenceSum = finiteResult(a.teeth * angleA + b.teeth * angleB, 'Mesh reference phase', [mesh.id]);
    if (mesh.phaseSumRad !== undefined) {
      requireFinite(mesh.phaseSumRad, 'Mesh phase sum', mesh.id);
      const phaseError = Math.abs(
        wrapSignedAngle(finiteResult(mesh.phaseSumRad - referenceSum, 'Mesh phase difference', [mesh.id])),
      );
      if (phaseError > PHASE_TOLERANCE_RAD) {
        fail(
          'phase_conflict',
          `Mesh ${mesh.id} contradicts the declared initial tooth phases by ${phaseError} rad.`,
          mesh.id,
          a.id,
          b.id,
        );
      }
    }
    compiledMeshes.push({ ...mesh, phaseSumRad: referenceSum });
    edges
      .get(a.shaftId)!
      .push({ destination: b.shaftId, ratio: fraction(-BigInt(a.teeth), BigInt(b.teeth)), meshId: mesh.id });
    edges
      .get(b.shaftId)!
      .push({ destination: a.shaftId, ratio: fraction(-BigInt(b.teeth), BigInt(a.teeth)), meshId: mesh.id });
  }

  for (const drive of definition.drives) {
    if (!shaftMap.has(drive.shaftId)) {
      fail('missing_reference', `Drive ${drive.id} refers to a missing shaft.`, drive.id, drive.shaftId);
    }
    requireFinite(drive.angularVelocityRadPerSec, 'Drive angular velocity', drive.id);
  }
  if (definition.drives.length === 0) {
    fail('missing_drive', 'A gear train requires one declared input drive.');
  }
  if (definition.drives.length > 1) {
    fail(
      'multiple_drives',
      'A single train cannot have multiple independent drives; remove the extra drive or compile separate trains.',
      ...definition.drives.map((drive) => drive.id),
    );
  }
  const drive = definition.drives[0];
  const ratios = new Map<string, Fraction>([[drive.shaftId, { numerator: 1n, denominator: 1n }]]);
  const queue = [drive.shaftId];
  for (let i = 0; i < queue.length; i++) {
    const source = queue[i];
    for (const edge of edges.get(source)!) {
      const candidate = multiply(ratios.get(source)!, edge.ratio);
      const previous = ratios.get(edge.destination);
      if (previous && !equalRatio(previous, candidate)) {
        fail(
          'ratio_loop_conflict',
          `Mesh ${edge.meshId} closes a contradictory gear ratio loop.`,
          edge.meshId,
          source,
          edge.destination,
        );
      }
      if (!previous) {
        ratios.set(edge.destination, candidate);
        queue.push(edge.destination);
      }
    }
  }
  const unconnected = [...shaftMap.keys()].filter((id) => !ratios.has(id));
  if (unconnected.length) {
    fail('unconnected_shaft', 'Every shaft in this train must be connected to its input.', ...unconnected);
  }

  let repeatTurns = 1n;
  const shafts: CompiledShaft[] = [];
  for (const shaft of shaftMap.values()) {
    const ratio = ratios.get(shaft.id)!;
    const numericRatio = ratioAsNumber(ratio);
    if (!Number.isFinite(numericRatio) || numericRatio === 0) {
      fail(
        'numeric_range',
        `The ratio of shaft ${shaft.id} cannot be represented accurately for preview.`,
        shaft.id,
      );
    }
    repeatTurns = (repeatTurns / gcd(repeatTurns, ratio.denominator)) * ratio.denominator;
    shafts.push({
      id: shaft.id,
      initialAngleRad: shaft.initialAngleRad ?? 0,
      ratioToInput: numericRatio,
      exactRatioToInput: Object.freeze({
        numerator: ratio.numerator.toString(),
        denominator: ratio.denominator.toString(),
      }),
    });
  }
  const repeatAngle = Number(repeatTurns) * TAU;
  if (!Number.isFinite(repeatAngle)) {
    fail('numeric_range', 'The full-pose repeat interval exceeds the representable range.');
  }

  return Object.freeze({
    kind: 'fixed-centre-external-gear-train' as const,
    model: 'ideal-kinematics' as const,
    drive: Object.freeze({ ...drive }),
    shafts: Object.freeze(shafts.map((shaft) => Object.freeze(shaft))),
    gears: Object.freeze(
      definition.gears.map((gear) => Object.freeze({ ...gear, phaseRad: gear.phaseRad ?? 0 })),
    ),
    meshes: Object.freeze(compiledMeshes.map((mesh) => Object.freeze(mesh))),
    fullPoseRepeatInputTurns: repeatTurns.toString(),
    fullPoseRepeatInputAngleRad: repeatAngle,
  });
}

/** Sample an explicit input angle, for deterministic seeking or hand dragging. */
export function sampleGearTrainAtInputAngle(
  train: CompiledGearTrain,
  inputAngleDeltaRad: number,
  inputAngularVelocityRadPerSec = train.drive.angularVelocityRadPerSec,
  timeSec = 0,
): GearTrainSample {
  requireFinite(inputAngleDeltaRad, 'Input angle delta');
  requireFinite(inputAngularVelocityRadPerSec, 'Input angular velocity');
  requireFinite(timeSec, 'Sample time');
  const shafts = train.shafts.map((shaft) => {
    const angleRad = finiteResult(
      shaft.initialAngleRad + shaft.ratioToInput * inputAngleDeltaRad,
      'Shaft angle',
      [shaft.id],
    );
    const angularVelocityRadPerSec = finiteResult(
      shaft.ratioToInput * inputAngularVelocityRadPerSec,
      'Shaft angular velocity',
      [shaft.id],
    );
    return {
      id: shaft.id,
      angleRad,
      angularVelocityRadPerSec,
      rpm: finiteResult((angularVelocityRadPerSec * 60) / TAU, 'Shaft rpm', [shaft.id]),
    };
  });
  const shaftMap = new Map(shafts.map((shaft) => [shaft.id, shaft]));
  const gears = train.gears.map((gear) => {
    const shaft = shaftMap.get(gear.shaftId)!;
    return {
      id: gear.id,
      shaftId: gear.shaftId,
      teeth: gear.teeth,
      angleRad: finiteResult(shaft.angleRad + gear.phaseRad, 'Gear angle', [gear.id]),
      angularVelocityRadPerSec: shaft.angularVelocityRadPerSec,
      rpm: shaft.rpm,
    };
  });
  return { model: 'ideal-kinematics', timeSec, inputAngleDeltaRad, shafts, gears };
}

/** Negative times and speeds are valid; seeking never accumulates angle drift. */
export function sampleGearTrain(train: CompiledGearTrain, timeSec: number): GearTrainSample {
  requireFinite(timeSec, 'Sample time');
  return sampleGearTrainAtInputAngle(
    train,
    finiteResult(train.drive.angularVelocityRadPerSec * timeSec, 'Input angle delta', [train.drive.id]),
    train.drive.angularVelocityRadPerSec,
    timeSec,
  );
}

export interface SliderCrankDefinition {
  crankRadiusMm: number;
  rodLengthMm: number;
  /** Slider track y coordinate relative to the crank centre. Defaults to 0. */
  offsetMm?: number;
  /** Selects the positive or negative x assembly branch. Defaults to positive. */
  branch?: 'positive' | 'negative';
}

export interface SliderCrankRange {
  minimumMm: number;
  maximumMm: number;
  strokeMm: number;
  minimumAtAngleRad: number;
  maximumAtAngleRad: number;
  periodRad: number;
  method: 'analytic-full-cycle';
}

export interface SliderCrankSample {
  model: 'ideal-kinematics';
  crankAngleRad: number;
  crankPinMm: [number, number];
  sliderMm: [number, number];
  sliderPositionMm: number;
  sliderVelocityMmPerSec: number;
  /** Exact orientation of the rod from crank pin toward slider pin. */
  rodAngleRad: number;
  rodAngularVelocityRadPerSec: number;
  range: SliderCrankRange;
}

function validateSliderCrank(definition: SliderCrankDefinition): {
  r: number;
  l: number;
  e: number;
  sign: 1 | -1;
} {
  const r = definition.crankRadiusMm;
  const l = definition.rodLengthMm;
  const e = definition.offsetMm ?? 0;
  requireFinite(r, 'Crank radius');
  requireFinite(l, 'Rod length');
  requireFinite(e, 'Slider offset');
  if (r <= 0 || l <= 0) {
    fail('invalid_parameter', 'Crank radius and rod length must be positive.');
  }
  if (
    definition.branch !== undefined &&
    definition.branch !== 'positive' &&
    definition.branch !== 'negative'
  ) {
    fail('invalid_parameter', 'Slider assembly branch must be positive or negative.');
  }
  if (l <= r + Math.abs(e)) {
    fail(
      'invalid_parameter',
      'The rod must exceed crank radius plus absolute track offset for a non-degenerate full rotation.',
    );
  }
  return { r, l, e, sign: definition.branch === 'negative' ? -1 : 1 };
}

function axialProjection(length: number, transverse: number): number {
  // √(length² - transverse²), without overflowing the squares or cancelling
  // near a dead centre. Strict full-rotation validation ensures a positive root.
  const offset = Math.abs(transverse);
  const projection = Math.sqrt(length - offset) * Math.sqrt(length) * Math.sqrt(1 + offset / length);
  if (!Number.isFinite(projection) || projection <= 0) {
    fail('numeric_range', 'The slider-crank axial projection cannot be represented at the supplied scale.');
  }
  return projection;
}

function wrapPositiveAngle(angle: number): number {
  return ((angle % TAU) + TAU) % TAU;
}

/** Exact full-cycle extrema; no endpoint or sparse pose sampling is used. */
export function sliderCrankRange(definition: SliderCrankDefinition): SliderCrankRange {
  const { r, l, e, sign } = validateSliderCrank(definition);
  const outer = axialProjection(finiteResult(l + r, 'Outer dead-centre radius'), e);
  const inner = axialProjection(l - r, e);
  const stroke = outer - inner;
  if (stroke <= 0) {
    fail(
      'numeric_range',
      'The slider-crank stroke is smaller than the representable resolution at the supplied scale.',
    );
  }
  const outerAngle = wrapPositiveAngle(Math.atan2(e, sign * outer));
  const innerAngle = wrapPositiveAngle(Math.atan2(e, sign * inner) + Math.PI);
  return {
    minimumMm: sign === 1 ? inner : -outer,
    maximumMm: sign === 1 ? outer : -inner,
    strokeMm: stroke,
    minimumAtAngleRad: sign === 1 ? innerAngle : outerAngle,
    maximumAtAngleRad: sign === 1 ? outerAngle : innerAngle,
    periodRad: TAU,
    method: 'analytic-full-cycle',
  };
}

/** Exact pin closure and analytical velocity for an offset planar slider crank. */
export function sampleSliderCrank(
  definition: SliderCrankDefinition,
  crankAngleRad: number,
  crankAngularVelocityRadPerSec = 0,
): SliderCrankSample {
  const { r, l, e, sign } = validateSliderCrank(definition);
  requireFinite(crankAngleRad, 'Crank angle');
  requireFinite(crankAngularVelocityRadPerSec, 'Crank angular velocity');
  const sin = Math.sin(crankAngleRad);
  const cos = Math.cos(crankAngleRad);
  const crankX = r * cos;
  const crankY = r * sin;
  const rodY = e - crankY;
  const rodX = sign * axialProjection(l, rodY);
  const sliderPositionMm = finiteResult(crankX + rodX, 'Slider position');
  const sliderDerivative = -r * sin + r * cos * (rodY / rodX);
  const rodDerivative = (-r * cos) / rodX;
  return {
    model: 'ideal-kinematics',
    crankAngleRad,
    crankPinMm: [crankX, crankY],
    sliderMm: [sliderPositionMm, e],
    sliderPositionMm,
    sliderVelocityMmPerSec: finiteResult(sliderDerivative * crankAngularVelocityRadPerSec, 'Slider velocity'),
    rodAngleRad: Math.atan2(rodY, rodX),
    rodAngularVelocityRadPerSec: finiteResult(
      rodDerivative * crankAngularVelocityRadPerSec,
      'Rod angular velocity',
    ),
    range: sliderCrankRange(definition),
  };
}
