import type { Vec3 } from '../core/types';
import type { SpurGearParameters } from './gear-profile';
import { g2Entities, requiredG2Features, type MechanicsG2Data, type MechanismG2Membership } from './g2-model';

export type MechanicsFeature =
  | 'external-spur'
  | 'board-shaft'
  | 'slider-crank'
  | 'rack-pinion'
  | 'internal-spur'
  | 'planetary'
  | 'cam-follower'
  | 'linkage';

/** Supported persistent mechanics format. Every entity refers to existing cuttable Parts. */
export interface MechanicsData {
  schemaVersion: 1;
  requiredFeatures: MechanicsFeature[];
  bodies: BoardBody[];
  shafts: BoardShaft[];
  gears: ExternalSpurGear[];
  meshes: ExternalGearMeshRecord[];
  motionJoints: MotionJointRecord[];
  drives: RevoluteDrive[];
  sliderCranks: SliderCrankRecord[];
  mechanisms: MechanismRecord[];
  generatedModules: GeneratedBoardModule[];
  migrationWarnings: LegacyConnectionWarning[];
  g2?: MechanicsG2Data;
}

export interface BoardBody {
  id: string;
  name: string;
  partIds: string[];
  referencePartId: string;
  role: 'frame' | 'rotor' | 'link' | 'slider';
  /** Explicit valid glue records; membership alone is never a rigid coupling. */
  fixedSourceJointIds: string[];
}
export interface LocalAxisFrame {
  originMm: Vec3;
  axisUnit: Vec3;
  zeroDirectionUnit: Vec3;
}
export interface BoardShaft {
  id: string;
  name: string;
  bodyId: string;
  axis: LocalAxisFrame;
  journalPartIds: string[];
  corePartIds: string[];
  hubPartIds: string[];
  collarPartIds: string[];
  initialAngleRad: number;
}
export interface GenerationStamp {
  generatorVersion: string;
  geometryDigest: string;
  recipeDigest: string;
  attachment: 'parametric' | 'detached';
}
export interface ExternalSpurGear {
  id: string;
  name: string;
  type: 'external-spur';
  partId: string;
  shaftId: string | null;
  phaseRad: number;
  parameters: Required<SpurGearParameters>;
  generation: GenerationStamp;
}
export interface ExternalGearMeshRecord {
  id: string;
  name: string;
  type: 'external';
  gearAId: string;
  gearBId: string;
  phaseSumRad: number;
}
export interface MotionJointBase {
  id: string;
  name: string;
  bodyAId: string;
  bodyBId: string;
  /** Local to each body's referencePart design matrix; never world/runtime poses. */
  anchorAmm: Vec3;
  anchorBmm: Vec3;
}
export interface FixedMotionJoint extends MotionJointBase {
  type: 'fixed';
  sourceJointIds: string[];
}
export interface BearingSeat {
  supportPartId: string;
  holeIndex: number;
  journalPartIds: string[];
  radialClearanceMm: number;
}
export interface AxialStopPair {
  direction: 'negative' | 'positive';
  movingPartId: string;
  supportPartId: string;
  allowanceMm: number;
}
export interface RevoluteMotionJoint extends MotionJointBase {
  type: 'revolute';
  axisAUnit: Vec3;
  axisBUnit: Vec3;
  limitsRad: [number, number] | null;
  bearingSeats: BearingSeat[];
  axialStops: AxialStopPair[];
}
export interface PrismaticMotionJoint extends MotionJointBase {
  type: 'prismatic';
  axisAUnit: Vec3;
  axisBUnit: Vec3;
  limitsMm: [number, number];
  guidePartIds: string[];
  movingPartIds: string[];
  runningClearanceMm: number;
}
export type MotionJointRecord = FixedMotionJoint | RevoluteMotionJoint | PrismaticMotionJoint;
export interface RevoluteDrive {
  id: string;
  name: string;
  type: 'revolute-velocity';
  shaftId: string;
  jointId: string;
  angularVelocityRadPerSec: number;
  torqueLimitNmm: number;
  /** P-speed response in s^-1. Omitted legacy records use 40 without migration.
   * A target speed is not imposed: actual torque remains finite and bounded. */
  velocityGainPerSec?: number;
}
export const DEFAULT_DRIVE_VELOCITY_GAIN_PER_SEC = 40;
export function getDriveVelocityGainPerSec(drive: Pick<RevoluteDrive, 'velocityGainPerSec'>): number {
  const value =
    drive.velocityGainPerSec === undefined ? DEFAULT_DRIVE_VELOCITY_GAIN_PER_SEC : drive.velocityGainPerSec;
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError('驱动响应必须为有限正数，单位 s⁻¹。');
  }
  return value;
}
export interface SliderCrankRecord {
  id: string;
  name: string;
  crankShaftId: string;
  rodBodyId: string;
  sliderBodyId: string;
  crankPinJointId: string;
  sliderPinJointId: string;
  sliderGuideJointId: string;
  crankRadiusMm: number;
  rodLengthMm: number;
  offsetMm: number;
  branch: 'positive' | 'negative';
}
export interface MechanismRecord extends MechanismG2Membership {
  id: string;
  name: string;
  bodyIds: string[];
  shaftIds: string[];
  gearIds: string[];
  meshIds: string[];
  motionJointIds: string[];
  driveIds: string[];
  sliderCrankIds: string[];
  generatedModuleIds: string[];
  frameBodyIds: string[];
}
export type BoardModuleRecipe = (
  | {
      type: 'shaft-stack';
      diameterMm: number;
      discCount: number;
      collarDiameterMm: number;
      stockId: string | null;
    }
  | {
      type: 'bearing-support';
      widthMm: number;
      heightMm: number;
      boreDiameterMm: number;
      shaftLengthMm: number;
      radialClearanceMm: number;
      axialClearanceMm: number;
      baseWidthMm: number;
      baseDepthMm: number;
      stockId: string | null;
    }
  | {
      type: 'ring';
      purpose: 'hub' | 'washer' | 'collar';
      outerDiameterMm: number;
      boreDiameterMm: number;
      discCount: number;
      stockId: string | null;
    }
  | {
      type: 'square-pin';
      widthMm: number;
      journalDiameterMm: number;
      discCount: number;
      collarDiameterMm: number;
      stockId: string | null;
    }
  | {
      type: 'crank';
      radiusMm: number;
      armWidthMm: number;
      hubBoreDiameterMm: number;
      pinHoleDiameterMm: number;
      stockId: string | null;
    }
  | {
      type: 'connecting-rod';
      pinDistanceMm: number;
      widthMm: number;
      pinHoleDiameterMm: number;
      stockId: string | null;
    }
  | {
      type: 'slider-guide';
      travelMm: number;
      initialPositionMm: number;
      sliderWidthMm: number;
      sliderLengthMm: number;
      railWidthMm: number;
      clearanceMm: number;
      verticalClearanceMm: number;
      pinHoleDiameterMm: number;
      stopWidthMm: number;
      stockId: string | null;
    }
) & { chordToleranceMm: number };
export interface GeneratedBoardModule {
  id: string;
  name: string;
  recipe: BoardModuleRecipe;
  partIds: string[];
  sourceJointIds: string[];
  referencePartId: string;
  moduleId: string | null;
  generatorVersion: string;
  partGeometryDigests: { partId: string; geometryDigest: string }[];
  attachment: 'parametric' | 'detached';
}
export interface LegacyConnectionWarning {
  jointId: string;
  code: 'LEGACY_NAME_BASED_LOCK';
  source: 'glue-groups-name-rule';
  originalJointDigest: string;
  confirmationSourceDigest: string | null;
  state: 'unreviewed' | 'confirmed-contact' | 'replaced-explicitly';
  replacementMotionJointId: string | null;
}

export const SUPPORTED_MECHANICS_FEATURES: readonly MechanicsFeature[] = Object.freeze([
  'external-spur',
  'board-shaft',
  'slider-crank',
]);

/** A fresh data object; reading an old project must not install it or mark dirty. */
export function createEmptyMechanics(): MechanicsData {
  return {
    schemaVersion: 1,
    requiredFeatures: [],
    bodies: [],
    shafts: [],
    gears: [],
    meshes: [],
    motionJoints: [],
    drives: [],
    sliderCranks: [],
    mechanisms: [],
    generatedModules: [],
    migrationWarnings: [],
  };
}

/** Persistent entities with IDs; migration warning IDs deliberately belong to old joints. */
export function mechanicsEntities(data: MechanicsData): Array<{ id: string }> {
  return [
    ...data.bodies,
    ...data.shafts,
    ...data.gears,
    ...data.meshes,
    ...data.motionJoints,
    ...data.drives,
    ...data.sliderCranks,
    ...data.mechanisms,
    ...data.generatedModules,
    ...(data.g2 ? g2Entities(data.g2) : []),
  ];
}

/** Derive minimum feature flags from actual contents, not caller-supplied metadata. */
export function requiredMechanicsFeatures(data: MechanicsData): MechanicsFeature[] {
  const result = new Set<MechanicsFeature>();
  if (data.gears.length || data.meshes.length) {
    result.add('external-spur');
  }
  if (
    data.shafts.length ||
    data.drives.length ||
    data.motionJoints.some((joint) => joint.type === 'revolute') ||
    data.generatedModules.some((module) =>
      ['shaft-stack', 'bearing-support', 'ring', 'square-pin'].includes(module.recipe.type),
    )
  ) {
    result.add('board-shaft');
  }
  if (
    data.sliderCranks.length ||
    data.motionJoints.some((joint) => joint.type === 'prismatic') ||
    data.generatedModules.some((module) =>
      ['crank', 'connecting-rod', 'slider-guide'].includes(module.recipe.type),
    )
  ) {
    result.add('slider-crank');
  }
  if (data.g2) {
    requiredG2Features(data.g2).forEach((feature) => result.add(feature));
  }
  return [...result];
}
