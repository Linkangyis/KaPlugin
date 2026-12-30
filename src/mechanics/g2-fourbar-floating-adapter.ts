import { EditorError, type Project } from '../core/types';
import {
  prepareFourBarPhysicalMechanism,
  isFourBarPhysicalPreparationCurrent,
  type FourBarPhysicalOptions,
} from './g2-fourbar-physical-preparation';
import {
  registerFourBarFloatingMechanism,
  createFloatingBoardStepper,
  type FloatingPhysicsOptions,
} from './floating-base-physics';
import type { PreparedFourBarFloatingMechanism } from './floating-system-types';

const preparations = new WeakSet<PreparedFourBarFloatingMechanism>();
export async function prepareFourBarFloatingMechanism(
  project: Project,
  mechanismId: string,
  options: FourBarPhysicalOptions,
): Promise<PreparedFourBarFloatingMechanism> {
  const source = await prepareFourBarPhysicalMechanism(project, mechanismId, options);
  if (source.status !== 'ready') {
    return {
      projectId: source.projectId,
      revision: source.revision,
      mechanismId: source.mechanismId,
      status: source.status,
      reason: source.reason,
      driveReaction: source.driveReaction,
      declaredDensityKgM3: source.declaredDensityKgM3,
      basePositionWorldMm: source.basePositionWorldMm,
      baseRotationWorld: source.baseRotationWorld,
      frameBodyId: source.frameBodyId,
      frameParts: source.rigidBodies.find((body) => body.role === 'frame')?.parts ?? [],
      sourcePartIds: source.sourcePartIds,
      scope: source.scope,
      fourBarPreparation: source,
      rigidBodies: source.rigidBodies,
      motor: source.motor,
    };
  }
  const registered = registerFourBarFloatingMechanism(project, source);
  preparations.add(registered);
  return registered;
}
export function isFourBarFloatingPreparationCurrent(
  project: Project,
  prepared: PreparedFourBarFloatingMechanism,
): boolean {
  return (
    preparations.has(prepared) &&
    prepared.status === 'ready' &&
    isFourBarPhysicalPreparationCurrent(project, prepared.fourBarPreparation)
  );
}
export function createFourBarFloatingStepper(
  project: Project,
  prepared: PreparedFourBarFloatingMechanism,
  options: FloatingPhysicsOptions,
) {
  if (!isFourBarFloatingPreparationCurrent(project, prepared)) {
    throw new EditorError(
      'FOURBAR_FLOATING_SOURCE_STALE',
      'Actual four-bar source is stale, incomplete or not an internally registered board preparation.',
    );
  }
  return createFloatingBoardStepper(prepared, options);
}
