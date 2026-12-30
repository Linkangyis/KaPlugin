import type { Part, Vec3 } from '../core/types';
import type { FloatingBodyKinematics, FloatingDriveReaction, UnitQuaternion } from './floating-base-physics';
import type { FourBarPhysicalPreparation } from './g2-fourbar-physical-preparation';

/** Common source data do not equate the number of rigid bodies with the number
 * of independent coordinates, and do not invent rotors or slider-crank loads. */
export interface PreparedFloatingMechanism {
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'ready' | 'failed' | 'incomplete';
  reason?: string;
  driveReaction: FloatingDriveReaction;
  declaredDensityKgM3: number;
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  frameBodyId: string | null;
  frameParts: Part[];
  sourcePartIds: string[];
  evaluateBodies?: (angleDeltaRad: readonly number[]) => FloatingBodyKinematics[];
  scope: string;
}
export interface PreparedFourBarFloatingMechanism extends PreparedFloatingMechanism {
  fourBarPreparation: FourBarPhysicalPreparation;
  rigidBodies: FourBarPhysicalPreparation['rigidBodies'];
  motor: FourBarPhysicalPreparation['motor'];
}
/** This private-cache contract is installed only from a live original-source
 * compiler capability. A caller-supplied callback is never an admission route. */
export interface FloatingPinClosureContract {
  kind: 'four-real-pin-linkage';
  coordinateCount: 1;
  inputCoordinate: 0;
  constraintSourceJointIds: [string, string, string, string];
  sourceDigest: string;
  pointMotionBounds: (
    bodyId: string,
    pointInitialFrameMm: Vec3,
    deltaRad: number,
  ) => { norm: number; first: number; second: number };
  certifyMaterialInterval: (
    from: readonly number[],
    to: readonly number[],
  ) => { status: 'passed' | 'incomplete'; reason?: string };
}
