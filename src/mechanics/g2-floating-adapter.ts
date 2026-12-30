import { EditorError, type Project } from '../core/types';
import {
  prepareG2PhysicalMechanism,
  isG2PhysicalPreparationCurrent,
  type G2PhysicalPreparationOptions,
} from './g2-physical-preparation';
import {
  registerG2FloatingMechanism,
  createFloatingBoardStepper,
  type PreparedG2FloatingMechanism,
  type FloatingPhysicsOptions,
} from './floating-base-physics';

const preparations = new WeakSet<PreparedG2FloatingMechanism>();

/** The shared contact integrator consumes the G2 compiler's actual board mass
 * and independent shaft coordinates. No G1 slider report or ideal gear ratio
 * is synthesized to satisfy an unrelated preparation contract. */
export async function prepareG2FloatingBoardMechanism(
  project: Project,
  mechanismId: string,
  options: G2PhysicalPreparationOptions,
): Promise<PreparedG2FloatingMechanism> {
  const source = await prepareG2PhysicalMechanism(project, mechanismId, options);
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
      frameParts: source.frameParts,
      rotors: source.rotors,
      loads: [],
      motor: source.motor,
      sourcePartIds: source.sourcePartIds,
      scope: source.scope,
      g2Preparation: source,
    };
  }
  const registered = registerG2FloatingMechanism(project, source);
  preparations.add(registered);
  return registered;
}

export function isG2FloatingPreparationCurrent(
  project: Project,
  preparation: PreparedG2FloatingMechanism,
): boolean {
  return (
    preparations.has(preparation) &&
    preparation.status === 'ready' &&
    isG2PhysicalPreparationCurrent(project, preparation.g2Preparation)
  );
}

/** Recheck the complete original source before opening a trajectory. The
 * immutable internal cache keeps all accepted steps on that one source; the
 * outer job still checks project revision/source digest before publishing. */
export function createG2FloatingBoardStepper(
  project: Project,
  preparation: PreparedG2FloatingMechanism,
  options: FloatingPhysicsOptions,
) {
  if (!isG2FloatingPreparationCurrent(project, preparation)) {
    throw new EditorError(
      'G2_FLOATING_SOURCE_STALE',
      'G2 physical source is stale, incomplete or not an internally registered board preparation.',
    );
  }
  return createFloatingBoardStepper(preparation, options);
}
