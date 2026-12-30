import type { GenerationStamp } from './model';
import type { InternalSpurGearParameters } from './internal-gear-profile';
import type { RackProfileParameters } from './rack-profile';
import type { InlineRollerCamParameters } from './cam-profile';
import type { Vec3 } from '../core/types';

/** Optional extension. Absence stays absent when reading/saving a G1 project.
 * All material is an existing Part; bindings refer to actual G1 bodies/shafts.
 * These records describe a saveable design, never a production/physics pass. */
export interface MechanicsG2Data {
  schemaVersion: 1;
  internalGears: InternalGearRecord[];
  racks: RackRecord[];
  cams: CamRecord[];
  fixedGearBindings: FixedExternalGearBinding[];
  internalMeshes: InternalMeshRecord[];
  rackMeshes: RackMeshRecord[];
  planetaries: PlanetaryRecord[];
  /** Optional additions preserve earlier G2 design drafts byte-for-byte on reads. */
  camFollowers?: CamFollowerRecord[];
  fourBars?: FourBarRecord[];
}
export interface InternalGearRecord {
  id: string;
  name: string;
  type: 'internal-spur';
  partId: string;
  stockId: string | null;
  /** Mutually exclusive. Both null is a saveable unbound draft. */
  shaftId: string | null;
  fixedBodyId: string | null;
  /** Shaft binding: angle relative to shaft zero minus initialAngleRad.
   * A fixed/unbound record uses the actual Part matrix for tooth phase. */
  phaseRad: number;
  parameters: Required<InternalSpurGearParameters>;
  generation: GenerationStamp;
}
export interface RackRecord {
  id: string;
  name: string;
  type: 'rack';
  partId: string;
  stockId: string | null;
  bodyId: string | null;
  prismaticJointId: string | null;
  parameters: Required<RackProfileParameters>;
  generation: GenerationStamp;
}
export interface CamRecord {
  id: string;
  name: string;
  type: 'inline-roller-cam';
  partId: string;
  stockId: string | null;
  shaftId: string | null;
  fixedBodyId: string | null;
  /** Same shaft convention as InternalGearRecord; fixed geometry reads Part. */
  phaseRad: number;
  parameters: Required<InlineRollerCamParameters>;
  generation: GenerationStamp;
}
/** A fixed external gear keeps its G1 true profile and has NO phantom shaft.
 * Its Part belongs to the named body; runtime must prove that body's frame glue. */
export interface FixedExternalGearBinding {
  id: string;
  name: string;
  type: 'fixed-external-gear';
  gearId: string;
  fixedBodyId: string;
}
export interface InternalMeshRecord {
  id: string;
  name: string;
  type: 'internal';
  pinionGearId: string;
  internalGearId: string;
  phaseDifferenceRad: number;
}
export interface RackMeshRecord {
  id: string;
  name: string;
  type: 'rack-pinion';
  pinionGearId: string;
  rackId: string;
  travelSign: 1 | -1;
  phaseInvariantRad: number;
}
export type PlanetaryMember = 'sun' | 'ring' | 'carrier';
export interface PlanetaryPlanetRecord {
  gearId: string;
  shaftId: string;
  carrierJointId: string;
  /** Existing cuttable carrier hole and real bearing evidence, never orbit-only geometry. */
  carrierSupportPartId: string;
  carrierHoleIndex: number;
}
export interface PlanetaryRecord {
  id: string;
  name: string;
  type: 'standard-planetary';
  sunGearId: string;
  ringGearId: string;
  carrierBodyId: string;
  carrierShaftId: string | null;
  carrierAxisJointId: string | null;
  inputMember: PlanetaryMember;
  fixedMember: PlanetaryMember;
  planets: PlanetaryPlanetRecord[];
}
/** Every roller, shaft, guide and capture track is an existing cuttable Part.
 * Free spin is explicitly unresolved, never silently frozen to zero. */
export interface CamFollowerRecord {
  id: string;
  name: string;
  type: 'inline-roller-follower';
  camId: string;
  followerBodyId: string;
  guideJointId: string;
  rollerBodyId: string;
  rollerPartIds: string[];
  /** null allows a wheel hole around an actual follower-owned cuttable pin.
   * Non-null names the real journal body's shaft, never a mandatory fake shaft. */
  rollerShaftId: string | null;
  rollerJointId: string;
  rollerSpin: 'free' | 'ideal-no-slip';
  closure:
    | { type: 'unassigned' }
    | { type: 'gravity'; gravityDirectionWorldUnit: Vec3 }
    | {
        type: 'closed-track';
        trackBodyId: string;
        trackPartIds: string[];
        slots: { partId: string; holeIndex: number }[];
      };
}
/** Four actual links with four explicit real revolute pivots. Dimensions are
 * nominal checks against real anchors, never instructions to fabricate meshes. */
export interface FourBarRecord {
  id: string;
  name: string;
  type: 'four-bar';
  frameBodyId: string;
  inputShaftId: string;
  couplerBodyId: string;
  outputShaftId: string;
  inputFrameJointId: string;
  inputCouplerJointId: string;
  couplerOutputJointId: string;
  outputFrameJointId: string;
  groundLengthMm: number;
  inputLengthMm: number;
  couplerLengthMm: number;
  outputLengthMm: number;
  /** Sign of cross(D-B,C-B): B=input end pin, D=output ground pivot,
   * C=coupler/output intersection, in the actual common axis plane. */
  branch: 'positive' | 'negative';
  /** Design input angle relative to actual ground pivots, not a passed range. */
  inputAngleRangeRad: [number, number];
}
export interface MechanismG2Membership {
  internalGearIds?: string[];
  rackIds?: string[];
  camIds?: string[];
  fixedGearBindingIds?: string[];
  internalMeshIds?: string[];
  rackMeshIds?: string[];
  planetaryIds?: string[];
  camFollowerIds?: string[];
  fourBarIds?: string[];
}
export const G2_MEMBER_FIELDS = [
  'internalGearIds',
  'rackIds',
  'camIds',
  'fixedGearBindingIds',
  'internalMeshIds',
  'rackMeshIds',
  'planetaryIds',
  'camFollowerIds',
  'fourBarIds',
] as const;
export const G2_COLLECTIONS = [
  'internalGears',
  'racks',
  'cams',
  'fixedGearBindings',
  'internalMeshes',
  'rackMeshes',
  'planetaries',
  'camFollowers',
  'fourBars',
] as const;
export function createEmptyMechanicsG2(): MechanicsG2Data {
  return {
    schemaVersion: 1,
    internalGears: [],
    racks: [],
    cams: [],
    fixedGearBindings: [],
    internalMeshes: [],
    rackMeshes: [],
    planetaries: [],
  };
}
export function g2Entities(data: MechanicsG2Data): Array<{ id: string }> {
  const result: Array<{ id: string }> = [];
  for (const key of G2_COLLECTIONS) {
    result.push(...(data[key] ?? []));
  }
  return result;
}
export function requiredG2Features(
  data: MechanicsG2Data,
): Array<'internal-spur' | 'rack-pinion' | 'planetary' | 'cam-follower' | 'linkage'> {
  const result: Array<'internal-spur' | 'rack-pinion' | 'planetary' | 'cam-follower' | 'linkage'> = [];
  if (data.internalGears.length || data.internalMeshes.length) {
    result.push('internal-spur');
  }
  if (data.racks.length || data.rackMeshes.length) {
    result.push('rack-pinion');
  }
  if (data.planetaries.length) {
    result.push('planetary');
  }
  if (data.cams.length || data.camFollowers?.length) {
    result.push('cam-follower');
  }
  if (data.fourBars?.length) {
    result.push('linkage');
  }
  return result;
}
