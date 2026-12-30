import * as THREE from 'three';
import type { Project, Vec3 } from '../core/types';
import type { CamPhysicalPreparation } from './g2-cam-physical-preparation';
import { isCamPhysicalPreparationCurrent } from './g2-cam-physical-preparation';
import type { CamFloatingPose } from './cam-floating-dynamics';
import {
  captureCamContinuationWitnesses,
  createCamFiniteFaceCoordinatePath,
  certifyCamFiniteFaceMaterialPath,
  evaluateCamFiniteFaceCoordinates,
  locateCamIncidentVertexEvent,
  locateCamOwnerEdgeEvent,
  type CamContinuationRegistry,
  type CamContinuationWitness,
} from './cam-contact-continuation';
import { sampleBoardCoordinatePath } from './board-coordinate-path';
import {
  evaluateCamFiniteFaceMass,
  embedCamFiniteFaceVelocity,
  restrictCamFiniteFaceCovector,
  reconstructCamFiniteFaceReaction,
} from './cam-finite-face-mass';
import {
  compileBoardGroundBoundaries,
  boardGroundContacts,
  certifyBoardGroundAnalyticPath,
  type BoardGroundRegistry,
} from './board-ground-boundaries';
import { constrainedBoardContactForce } from './floating-contact-force';
import {
  constrainedFloatingKick,
  floatingDriveForce,
  type FloatingContactConstraint,
} from './floating-base-physics';
import { assembleBoardCoordinateMass } from './board-motion-chain';

const grounds = new WeakMap<CamPhysicalPreparation, BoardGroundRegistry>();
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const axis = (pose: CamFloatingPose) =>
  new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...pose.rotationWorld)).toArray() as Vec3;
/** One unconsumed fixed-h candidate on an ACTUAL finite active contact.
 * Full system source/force reconstruction, curved material and free-base ground
 * proofs are returned to the owning integrator. It still has to verify true
 * step/cumulative work and commit atomically. This API never grants production
 * acceptance and refuses tensile contact or unlocated feature/ground events. */
export function proposeCamFiniteFaceStep(
  project: Project,
  source: CamPhysicalPreparation,
  registry: CamContinuationRegistry,
  witness: CamContinuationWitness,
  initial: CamFloatingPose,
  velocity: readonly number[],
  options: {
    durationSec: number;
    torqueNmm: number;
    groundYmm: number;
    groundFrictionCoefficient: number;
    featureIndex?: number;
  },
) {
  const h = options.durationSec;
  const featureIndex = options.featureIndex ?? 0;
  const feature = witness.features[featureIndex];
  const reject = (code: string, details?: unknown) => ({
    status: 'incomplete' as const,
    physicalPassed: false as const,
    code,
    details,
  });
  if (!isCamPhysicalPreparationCurrent(project, source)) {
    throw new Error('Finite-face step requires its fresh original source.');
  }
  if (
    !Array.isArray(velocity) ||
    velocity.length !== 9 ||
    !Array.from(velocity).every(Number.isFinite) ||
    ![h, options.torqueNmm, options.groundYmm, options.groundFrictionCoefficient].every(Number.isFinite) ||
    h <= 0 ||
    options.groundFrictionCoefficient < 0
  ) {
    throw new Error('Finite-face step conditions must be finite and complete.');
  }
  if (
    !feature ||
    Object.entries(witness.state).some(
      ([key, value]) => initial.mechanism[key as keyof typeof initial.mechanism] !== value,
    )
  ) {
    return reject('CAM_FACE_WITNESS_POSE_MISMATCH');
  }
  let ground = grounds.get(source);
  if (!ground) {
    ground = compileBoardGroundBoundaries(
      source.rigidBodies.flatMap((body) =>
        body.parts.map((part) => ({
          bodyId: body.id,
          part,
          motion: {
            kind: 'chain' as const,
            coordinateUnits: body.motion.coordinateUnits,
            operations: body.motion.operations,
          },
        })),
      ),
      source.coordinateUnits,
    );
    grounds.set(source, ground);
  }
  const independent = [...velocity.slice(0, 6), velocity[6], velocity[8]];
  const massAt = (pose: CamFloatingPose, v: readonly number[]) =>
    evaluateCamFiniteFaceMass(
      project,
      source,
      registry,
      witness,
      pose.mechanism.camAngleDeltaRad,
      pose.mechanism.rollerAngleDeltaRad,
      pose.rotationWorld,
      v,
      featureIndex,
    );
  if (
    !evaluateCamFiniteFaceCoordinates(
      project,
      registry,
      witness,
      initial.mechanism.camAngleDeltaRad,
      initial.mechanism.rollerAngleDeltaRad,
      featureIndex,
    ).finiteFaceInside
  ) {
    return reject('CAM_FACE_INITIAL_FEATURE_BOUNDARY');
  }
  const firstMass = massAt(initial, independent);
  const embedded = embedCamFiniteFaceVelocity(firstMass.face, independent);
  if (Math.abs(embedded[7] - velocity[7]) > 1e-9) {
    return reject('CAM_FACE_INITIAL_NORMAL_VELOCITY');
  }
  if (
    Math.abs(firstMass.face.state.followerDisplacementMm - initial.mechanism.followerDisplacementMm) > 1e-10
  ) {
    return reject('CAM_FACE_INITIAL_GAP');
  }
  const contacts = (pose: CamFloatingPose, mass: ReturnType<typeof massAt>) => {
    const q = mass.face.state;
    const full = boardGroundContacts(
      ground!,
      {
        positionWorldMm: pose.positionWorldMm,
        rotationWorld: pose.rotationWorld,
        coordinates: [q.camAngleDeltaRad, q.followerDisplacementMm, q.rollerAngleDeltaRad],
      },
      options.groundYmm,
      options.groundFrictionCoefficient,
    );
    const reduced: FloatingContactConstraint[] = full.map((contact) => ({
      ...contact,
      normalJacobian: restrictCamFiniteFaceCovector(mass.face, contact.normalJacobian),
      tangentJacobianPair: contact.tangentJacobianPair!.map((row) =>
        restrictCamFiniteFaceCovector(mass.face, row),
      ) as [number[], number[]],
    }));
    return { full, reduced };
  };
  const kick = (
    pose: CamFloatingPose,
    v: readonly number[],
    mass: ReturnType<typeof massAt>,
    rows: ReturnType<typeof contacts>,
  ) => {
    const force = floatingDriveForce(2, 0, options.torqueNmm, axis(pose), source.driveReaction);
    return (
      constrainedBoardContactForce(mass.system, v, force, rows.reduced, h / 2) ??
      constrainedFloatingKick(mass.system, v, force, rows.reduced, h / 2)
    );
  };
  const reaction = (
    pose: CamFloatingPose,
    mass: ReturnType<typeof massAt>,
    rows: ReturnType<typeof contacts>,
    response: ReturnType<typeof kick>,
  ) => {
    const current = captureCamContinuationWitnesses(project, registry, mass.face.state, pose).find((w) =>
      w.features.some(
        (f) =>
          f.ownerPartId === feature.ownerPartId &&
          f.incidentPartId === feature.incidentPartId &&
          f.ownerEdgeIndex === feature.ownerEdgeIndex &&
          f.incidentVertexIndex === feature.incidentVertexIndex,
      ),
    );
    if (!current) {
      return null;
    }
    const states = new Map(response.contacts.map((state) => [state.id, state]));
    return reconstructCamFiniteFaceReaction(
      mass,
      response.velocity,
      h / 2,
      floatingDriveForce(3, 0, options.torqueNmm, axis(pose), source.driveReaction),
      rows.full.map((contact) => ({ contact, impulseKgMmPerSec: states.get(contact.id)!.impulseKgMmPerSec })),
    );
  };
  const firstRows = contacts(initial, firstMass);
  if (firstRows.reduced.some((row) => dot(row.normalJacobian, independent) < -1e-9)) {
    return reject('CAM_FACE_INITIAL_GROUND_IMPACT');
  }
  const first = kick(initial, independent, firstMass, firstRows);
  if (first.status !== 'passed') {
    return reject('CAM_FACE_FIRST_FORCE_UNRESOLVED', first);
  }
  const firstReaction = reaction(initial, firstMass, firstRows, first);
  if (firstReaction?.status !== 'compressive') {
    return reject('CAM_FACE_FIRST_REACTION_NOT_COMPRESSIVE', firstReaction);
  }
  const events = [
    locateCamIncidentVertexEvent(project, registry, witness, independent, first.velocity, h, featureIndex),
    locateCamOwnerEdgeEvent(project, registry, witness, independent, first.velocity, h, featureIndex),
  ]
    .filter((event) => event !== null)
    .sort((a, b) => a.atSeconds - b.atSeconds);
  const endingEvent = events[0] ?? null;
  if (endingEvent && !endingEvent.endpointWithinMaterialTolerance) {
    return { status: 'event' as const, physicalPassed: false as const, event: endingEvent };
  }
  const middleVelocity = first.velocity;
  const angular = new THREE.Vector3(...(middleVelocity.slice(3, 6) as Vec3)).multiplyScalar(h);
  const baseSweep = angular.length();
  if (baseSweep >= Math.PI) {
    return reject('CAM_FACE_BASE_SWEEP');
  }
  let path: ReturnType<typeof createCamFiniteFaceCoordinatePath>;
  try {
    path = createCamFiniteFaceCoordinatePath(
      project,
      registry,
      witness,
      initial.mechanism.camAngleDeltaRad + middleVelocity[6] * h,
      initial.mechanism.rollerAngleDeltaRad + middleVelocity[7] * h,
      featureIndex,
    );
  } catch (error) {
    return reject('CAM_FACE_FEATURE_EVENT_UNLOCATED', {
      reason: String(error),
      geometry: (error as { details?: unknown })?.details,
      feature,
      firstFace: firstMass.face,
      proposedFace: evaluateCamFiniteFaceCoordinates(
        project,
        registry,
        witness,
        initial.mechanism.camAngleDeltaRad + middleVelocity[6] * h,
        initial.mechanism.rollerAngleDeltaRad + middleVelocity[7] * h,
        featureIndex,
      ),
      endingEvent,
    });
  }
  const end = sampleBoardCoordinatePath(path.coordinatePath, 1).coordinates;
  const rotation = new THREE.Quaternion(...initial.rotationWorld);
  if (baseSweep) {
    rotation.premultiply(
      new THREE.Quaternion().setFromAxisAngle(angular.clone().divideScalar(baseSweep), baseSweep),
    );
  }
  const finalPose: CamFloatingPose = {
    positionWorldMm: initial.positionWorldMm.map((x, i) => x + middleVelocity[i] * h) as Vec3,
    rotationWorld: rotation.normalize().toArray(),
    mechanism: { camAngleDeltaRad: end[0], followerDisplacementMm: end[1], rollerAngleDeltaRad: end[2] },
  };
  const material = certifyCamFiniteFaceMaterialPath(project, registry, path);
  const groundProof = certifyBoardGroundAnalyticPath(
    ground,
    initial,
    finalPose,
    path.coordinatePath,
    options.groundYmm,
    { baseSweepAngleRad: baseSweep },
  );
  if (material.status !== 'passed' || groundProof.status !== 'passed') {
    return reject('CAM_FACE_TRAJECTORY_UNVERIFIED', { material, ground: groundProof });
  }
  const secondMass = massAt(finalPose, middleVelocity);
  const secondRows = contacts(finalPose, secondMass);
  const priorGroundIds = new Set(firstRows.full.map((row) => row.id));
  if (
    secondRows.reduced.some(
      (row) => !priorGroundIds.has(row.id) || dot(row.normalJacobian, middleVelocity) < -1e-9,
    )
  ) {
    return reject('CAM_FACE_GROUND_EVENT_UNLOCATED');
  }
  const second = kick(finalPose, middleVelocity, secondMass, secondRows);
  if (second.status !== 'passed') {
    return reject('CAM_FACE_SECOND_FORCE_UNRESOLVED', second);
  }
  const secondReaction = reaction(finalPose, secondMass, secondRows, second);
  if (secondReaction?.status !== 'compressive') {
    return reject('CAM_FACE_SECOND_REACTION_NOT_COMPRESSIVE', secondReaction);
  }
  const finalVelocity = embedCamFiniteFaceVelocity(secondMass.face, second.velocity);
  const rotationIncrement = angular.toArray();
  // Audit the actual caller endpoints, not rounded re-evaluations of the
  // dependent coordinate or its velocity embedding inside the force solve.
  const initialK = assembleBoardCoordinateMass(
    source.evaluateBodies!(initial.mechanism),
    initial.rotationWorld,
    velocity,
  ).kineticEnergyKgMm2PerSec2;
  const finalK = assembleBoardCoordinateMass(
    source.evaluateBodies!(finalPose.mechanism),
    finalPose.rotationWorld,
    finalVelocity,
  ).kineticEnergyKgMm2PerSec2;
  const displacement = [
    0,
    0,
    0,
    ...rotationIncrement,
    finalPose.mechanism.camAngleDeltaRad - initial.mechanism.camAngleDeltaRad,
    finalPose.mechanism.followerDisplacementMm - initial.mechanism.followerDisplacementMm,
    finalPose.mechanism.rollerAngleDeltaRad - initial.mechanism.rollerAngleDeltaRad,
  ];
  return {
    status: 'candidate' as const,
    physicalPassed: false as const,
    sourceDigest: source.sourceDigest,
    sourcePartIds: [...source.sourcePartIds],
    durationSec: h,
    initialPose: structuredClone(initial),
    finalPose,
    initialVelocity: [...velocity],
    finalVelocity,
    initialKineticEnergy: initialK,
    finalKineticEnergy: finalK,
    actualMotorWork: dot(
      floatingDriveForce(3, 0, options.torqueNmm, axis(initial), source.driveReaction),
      displacement,
    ),
    forceMotorWork: first.motorWorkKgMm2PerSec2 + second.motorWorkKgMm2PerSec2,
    forceGravityWork: first.gravityWorkKgMm2PerSec2 + second.gravityWorkKgMm2PerSec2,
    contactWork: first.contactWorkKgMm2PerSec2 + second.contactWorkKgMm2PerSec2,
    positiveContactWork:
      Math.max(0, first.contactWorkKgMm2PerSec2) + Math.max(0, second.contactWorkKgMm2PerSec2),
    firstReaction,
    secondReaction,
    material,
    ground: groundProof,
    path,
    secondContactCount: secondRows.full.length + 1,
    endingEvent,
    scope:
      'Unconsumed local finite-face KDK candidate with full original source/mass, free base, actual curvature bias, compressive stage reactions and analytic material/ground path. The caller still owes true step/cumulative energy, source freshness, event chronology and atomic acceptance. No production pass.',
  };
}
