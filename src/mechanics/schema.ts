/** Standalone strict JSON schemas: no runtime import from core/schema. */
import { mechanicsG2Schema, mechanismG2MembershipProperties } from './g2-schema';
export type MechanicsSchema = Record<string, any>;
const id: MechanicsSchema = { type: 'string', minLength: 1, maxLength: 256 };
const name: MechanicsSchema = { type: 'string', minLength: 1, maxLength: 256 };
const num: MechanicsSchema = { type: 'number' };
const positive: MechanicsSchema = { type: 'number', exclusiveMinimum: 0 };
const nonnegative: MechanicsSchema = { type: 'number', minimum: 0 };
const vec3: MechanicsSchema = { type: 'array', items: num, minItems: 3, maxItems: 3 };
const pair: MechanicsSchema = { type: 'array', items: num, minItems: 2, maxItems: 2 };
const digest: MechanicsSchema = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const count: MechanicsSchema = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const nullable = (schema: MechanicsSchema): MechanicsSchema => ({ anyOf: [schema, { type: 'null' }] });
const list = (items: MechanicsSchema, minItems = 0): MechanicsSchema => ({ type: 'array', items, minItems });
const ids = (minItems = 0): MechanicsSchema => ({ ...list(id, minItems), uniqueItems: true });
const choices = (...values: string[]): MechanicsSchema => ({ enum: values });
const object = (
  properties: Record<string, MechanicsSchema>,
  required = Object.keys(properties),
): MechanicsSchema => ({ type: 'object', additionalProperties: false, properties, required });
const entity = { id, name };

export const axisFrameSchema = object({ originMm: vec3, axisUnit: vec3, zeroDirectionUnit: vec3 });
export const bodySchema = object({
  ...entity,
  partIds: ids(1),
  referencePartId: id,
  role: choices('frame', 'rotor', 'link', 'slider'),
  fixedSourceJointIds: ids(),
});
export const shaftSchema = object({
  ...entity,
  bodyId: id,
  axis: axisFrameSchema,
  journalPartIds: ids(),
  corePartIds: ids(),
  hubPartIds: ids(),
  collarPartIds: ids(),
  initialAngleRad: num,
});
export const gearParametersSchema = object({
  teeth: { type: 'integer', minimum: 3, maximum: Number.MAX_SAFE_INTEGER },
  moduleMm: positive,
  pressureAngleDeg: { type: 'number', minimum: 14.5, maximum: 30 },
  profileShift: { type: 'number', minimum: -0.5, maximum: 0.5 },
  backlashMm: nonnegative,
  boreDiameterMm: nonnegative,
  chordToleranceMm: positive,
});
export const generationStampSchema = object({
  generatorVersion: id,
  geometryDigest: digest,
  recipeDigest: digest,
  attachment: choices('parametric', 'detached'),
});
export const gearSchema = object({
  ...entity,
  type: { const: 'external-spur' },
  partId: id,
  shaftId: nullable(id),
  phaseRad: num,
  parameters: gearParametersSchema,
  generation: generationStampSchema,
});
export const gearMeshSchema = object({
  ...entity,
  type: { const: 'external' },
  gearAId: id,
  gearBId: id,
  phaseSumRad: num,
});

const motionBase = { ...entity, bodyAId: id, bodyBId: id, anchorAmm: vec3, anchorBmm: vec3 };
export const fixedMotionJointSchema = object({
  ...motionBase,
  type: { const: 'fixed' },
  sourceJointIds: ids(),
});
export const bearingSeatSchema = object({
  supportPartId: id,
  holeIndex: { type: 'integer', minimum: 0 },
  journalPartIds: ids(),
  radialClearanceMm: nonnegative,
});
export const axialStopSchema = object({
  direction: choices('negative', 'positive'),
  movingPartId: id,
  supportPartId: id,
  allowanceMm: nonnegative,
});
export const revoluteMotionJointSchema = object({
  ...motionBase,
  type: { const: 'revolute' },
  axisAUnit: vec3,
  axisBUnit: vec3,
  limitsRad: nullable(pair),
  bearingSeats: list(bearingSeatSchema),
  axialStops: list(axialStopSchema),
});
export const prismaticMotionJointSchema = object({
  ...motionBase,
  type: { const: 'prismatic' },
  axisAUnit: vec3,
  axisBUnit: vec3,
  limitsMm: pair,
  guidePartIds: ids(),
  movingPartIds: ids(),
  runningClearanceMm: nonnegative,
});
export const motionJointSchema: MechanicsSchema = {
  oneOf: [fixedMotionJointSchema, revoluteMotionJointSchema, prismaticMotionJointSchema],
};
export const driveSchema = object(
  {
    ...entity,
    type: { const: 'revolute-velocity' },
    shaftId: id,
    jointId: id,
    angularVelocityRadPerSec: num,
    torqueLimitNmm: positive,
    velocityGainPerSec: {
      ...positive,
      description:
        'P速度控制响应 s^-1；省略沿用40且不改写旧工程。响应更高会更积极追踪目标速度，但实际扭矩仍受torqueLimitNmm约束，不能保证实际rpm。',
    },
  },
  ['id', 'name', 'type', 'shaftId', 'jointId', 'angularVelocityRadPerSec', 'torqueLimitNmm'],
);
export const sliderCrankSchema = object({
  ...entity,
  crankShaftId: id,
  rodBodyId: id,
  sliderBodyId: id,
  crankPinJointId: id,
  sliderPinJointId: id,
  sliderGuideJointId: id,
  crankRadiusMm: positive,
  rodLengthMm: positive,
  offsetMm: num,
  branch: choices('positive', 'negative'),
});
export const mechanismSchema = object(
  {
    ...entity,
    bodyIds: ids(),
    shaftIds: ids(),
    gearIds: ids(),
    meshIds: ids(),
    motionJointIds: ids(),
    driveIds: ids(),
    sliderCrankIds: ids(),
    generatedModuleIds: ids(),
    frameBodyIds: ids(),
    ...mechanismG2MembershipProperties,
  },
  [
    'id',
    'name',
    'bodyIds',
    'shaftIds',
    'gearIds',
    'meshIds',
    'motionJointIds',
    'driveIds',
    'sliderCrankIds',
    'generatedModuleIds',
    'frameBodyIds',
  ],
);

export const boardModuleRecipeSchema: MechanicsSchema = {
  oneOf: [
    object({
      type: { const: 'shaft-stack' },
      diameterMm: positive,
      discCount: count,
      collarDiameterMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'bearing-support' },
      widthMm: positive,
      heightMm: positive,
      boreDiameterMm: positive,
      shaftLengthMm: positive,
      radialClearanceMm: nonnegative,
      axialClearanceMm: nonnegative,
      baseWidthMm: positive,
      baseDepthMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'ring' },
      purpose: choices('hub', 'washer', 'collar'),
      outerDiameterMm: positive,
      boreDiameterMm: nonnegative,
      discCount: count,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'square-pin' },
      widthMm: positive,
      journalDiameterMm: positive,
      discCount: count,
      collarDiameterMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'crank' },
      radiusMm: positive,
      armWidthMm: positive,
      hubBoreDiameterMm: nonnegative,
      pinHoleDiameterMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'connecting-rod' },
      pinDistanceMm: positive,
      widthMm: positive,
      pinHoleDiameterMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
    object({
      type: { const: 'slider-guide' },
      travelMm: positive,
      initialPositionMm: num,
      sliderWidthMm: positive,
      sliderLengthMm: positive,
      railWidthMm: positive,
      clearanceMm: nonnegative,
      verticalClearanceMm: nonnegative,
      pinHoleDiameterMm: positive,
      stopWidthMm: positive,
      stockId: nullable(id),
      chordToleranceMm: positive,
    }),
  ],
};
export const generatedModuleSchema = object({
  ...entity,
  recipe: boardModuleRecipeSchema,
  partIds: ids(1),
  referencePartId: id,
  moduleId: nullable(id),
  sourceJointIds: ids(),
  generatorVersion: id,
  partGeometryDigests: list(object({ partId: id, geometryDigest: digest }), 1),
  attachment: choices('parametric', 'detached'),
});
export const legacyConnectionWarningSchema = object({
  jointId: id,
  code: { const: 'LEGACY_NAME_BASED_LOCK' },
  source: { const: 'glue-groups-name-rule' },
  originalJointDigest: digest,
  confirmationSourceDigest: nullable(digest),
  state: choices('unreviewed', 'confirmed-contact', 'replaced-explicitly'),
  replacementMotionJointId: nullable(id),
});
export const mechanicsSchema = object(
  {
    schemaVersion: { const: 1 },
    requiredFeatures: {
      ...list(
        choices(
          'external-spur',
          'board-shaft',
          'slider-crank',
          'rack-pinion',
          'internal-spur',
          'planetary',
          'cam-follower',
          'linkage',
        ),
      ),
      uniqueItems: true,
    },
    bodies: list(bodySchema),
    shafts: list(shaftSchema),
    gears: list(gearSchema),
    meshes: list(gearMeshSchema),
    motionJoints: list(motionJointSchema),
    drives: list(driveSchema),
    sliderCranks: list(sliderCrankSchema),
    mechanisms: list(mechanismSchema),
    generatedModules: list(generatedModuleSchema),
    migrationWarnings: list(legacyConnectionWarningSchema),
    g2: mechanicsG2Schema,
  },
  [
    'schemaVersion',
    'requiredFeatures',
    'bodies',
    'shafts',
    'gears',
    'meshes',
    'motionJoints',
    'drives',
    'sliderCranks',
    'mechanisms',
    'generatedModules',
    'migrationWarnings',
  ],
);
