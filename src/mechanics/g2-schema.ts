/** Strict standalone G2 persistence schemas; never import core/schema. */
import type { MechanicsSchema } from './schema';
const id: MechanicsSchema = { type: 'string', minLength: 1, maxLength: 256 };
const num = { type: 'number' };
const positive = { type: 'number', exclusiveMinimum: 0 };
const nonnegative = { type: 'number', minimum: 0 };
const nullable = (s: MechanicsSchema) => ({ anyOf: [s, { type: 'null' }] });
const list = (s: MechanicsSchema, minItems = 0): MechanicsSchema => ({ type: 'array', items: s, minItems });
const vec2 = { ...list(num, 2), maxItems: 2 };
const vec3 = { ...list(num, 3), maxItems: 3 };
const pair = { ...list(num, 2), maxItems: 2 };
export const g2Object = (
  properties: Record<string, MechanicsSchema>,
  required = Object.keys(properties),
): MechanicsSchema => ({ type: 'object', additionalProperties: false, properties, required });
const entity = { id, name: id };
const digest = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const stamp = g2Object({
  generatorVersion: id,
  geometryDigest: digest,
  recipeDigest: digest,
  attachment: { enum: ['parametric', 'detached'] },
});
const dimensions = {
  teeth: { type: 'integer', minimum: 3, maximum: Number.MAX_SAFE_INTEGER },
  moduleMm: positive,
  pressureAngleDeg: { type: 'number', minimum: 14.5, maximum: 30 },
  profileShift: { const: 0 },
  backlashMm: nonnegative,
  minimumFeatureMm: positive,
  minimumBridgeMm: positive,
  chordToleranceMm: positive,
};
export const internalGearParametersSchema = g2Object({ ...dimensions, rimWidthMm: positive });
export const rackParametersSchema = g2Object({
  ...dimensions,
  teeth: { type: 'integer', minimum: 1, maximum: 100000 },
  backingDepthMm: positive,
  mountingHoles: list(g2Object({ center: vec2, diameterMm: positive })),
});
export const camParametersSchema = g2Object({
  baseRadiusMm: positive,
  liftMm: nonnegative,
  rollerRadiusMm: positive,
  riseAngleDeg: positive,
  highDwellAngleDeg: nonnegative,
  returnAngleDeg: positive,
  lowDwellAngleDeg: nonnegative,
  boreDiameterMm: nonnegative,
  maximumPressureAngleDeg: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 90 },
  minimumBridgeMm: positive,
  chordToleranceMm: positive,
});
const rotary = {
  partId: id,
  stockId: nullable(id),
  shaftId: nullable(id),
  fixedBodyId: nullable(id),
  phaseRad: num,
  generation: stamp,
};
export const internalGearRecordSchema = g2Object({
  ...entity,
  type: { const: 'internal-spur' },
  ...rotary,
  parameters: internalGearParametersSchema,
});
export const rackRecordSchema = g2Object({
  ...entity,
  type: { const: 'rack' },
  partId: id,
  stockId: nullable(id),
  bodyId: nullable(id),
  prismaticJointId: nullable(id),
  parameters: rackParametersSchema,
  generation: stamp,
});
export const camRecordSchema = g2Object({
  ...entity,
  type: { const: 'inline-roller-cam' },
  ...rotary,
  parameters: camParametersSchema,
});
export const fixedGearBindingSchema = g2Object({
  ...entity,
  type: { const: 'fixed-external-gear' },
  gearId: id,
  fixedBodyId: id,
});
export const internalMeshRecordSchema = g2Object({
  ...entity,
  type: { const: 'internal' },
  pinionGearId: id,
  internalGearId: id,
  phaseDifferenceRad: num,
});
export const rackMeshRecordSchema = g2Object({
  ...entity,
  type: { const: 'rack-pinion' },
  pinionGearId: id,
  rackId: id,
  travelSign: { enum: [1, -1] },
  phaseInvariantRad: num,
});
const planetaryMember = { enum: ['sun', 'ring', 'carrier'] };
export const planetaryRecordSchema = g2Object({
  ...entity,
  type: { const: 'standard-planetary' },
  sunGearId: id,
  ringGearId: id,
  carrierBodyId: id,
  carrierShaftId: nullable(id),
  carrierAxisJointId: nullable(id),
  inputMember: planetaryMember,
  fixedMember: planetaryMember,
  planets: list(
    g2Object({
      gearId: id,
      shaftId: id,
      carrierJointId: id,
      carrierSupportPartId: id,
      carrierHoleIndex: { type: 'integer', minimum: 0 },
    }),
    1,
  ),
});
export const camFollowerRecordSchema = g2Object({
  ...entity,
  type: { const: 'inline-roller-follower' },
  camId: id,
  followerBodyId: id,
  guideJointId: id,
  rollerBodyId: id,
  rollerPartIds: { ...list(id, 1), uniqueItems: true },
  rollerShaftId: nullable(id),
  rollerJointId: id,
  rollerSpin: { enum: ['free', 'ideal-no-slip'] },
  closure: {
    oneOf: [
      g2Object({ type: { const: 'unassigned' } }),
      g2Object({ type: { const: 'gravity' }, gravityDirectionWorldUnit: vec3 }),
      g2Object({
        type: { const: 'closed-track' },
        trackBodyId: id,
        trackPartIds: { ...list(id, 1), uniqueItems: true },
        slots: list(g2Object({ partId: id, holeIndex: { type: 'integer', minimum: 0 } }), 1),
      }),
    ],
  },
});
export const fourBarRecordSchema = g2Object({
  ...entity,
  type: { const: 'four-bar' },
  frameBodyId: id,
  inputShaftId: id,
  couplerBodyId: id,
  outputShaftId: id,
  inputFrameJointId: id,
  inputCouplerJointId: id,
  couplerOutputJointId: id,
  outputFrameJointId: id,
  groundLengthMm: positive,
  inputLengthMm: positive,
  couplerLengthMm: positive,
  outputLengthMm: positive,
  branch: { enum: ['positive', 'negative'] },
  inputAngleRangeRad: pair,
});
export const mechanicsG2Schema = g2Object(
  {
    schemaVersion: { const: 1 },
    internalGears: list(internalGearRecordSchema),
    racks: list(rackRecordSchema),
    cams: list(camRecordSchema),
    fixedGearBindings: list(fixedGearBindingSchema),
    internalMeshes: list(internalMeshRecordSchema),
    rackMeshes: list(rackMeshRecordSchema),
    planetaries: list(planetaryRecordSchema),
    camFollowers: list(camFollowerRecordSchema),
    fourBars: list(fourBarRecordSchema),
  },
  [
    'schemaVersion',
    'internalGears',
    'racks',
    'cams',
    'fixedGearBindings',
    'internalMeshes',
    'rackMeshes',
    'planetaries',
  ],
);
export const mechanismG2MembershipProperties: Record<string, MechanicsSchema> = Object.fromEntries(
  [
    'internalGearIds',
    'rackIds',
    'camIds',
    'fixedGearBindingIds',
    'internalMeshIds',
    'rackMeshIds',
    'planetaryIds',
    'camFollowerIds',
    'fourBarIds',
  ].map((key) => [key, { ...list(id), uniqueItems: true }]),
);
