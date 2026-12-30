import type { Project, Vec3 } from '../core/types';
import type { UnitQuaternion, FloatingContactConstraint } from './floating-base-physics';
import { assembleBoardCoordinateMass, type BoardCoordinateKinematics } from './board-motion-chain';
import { isCamPhysicalPreparationCurrent, type CamPhysicalPreparation } from './g2-cam-physical-preparation';
import {
  evaluateCamFiniteFaceCoordinates,
  type CamContinuationRegistry,
  type CamContinuationWitness,
} from './cam-contact-continuation';
import { preciseSumProducts } from './floating-precise-sums';

type Face = ReturnType<typeof evaluateCamFiniteFaceCoordinates>;
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
function finite(values: readonly number[], length: number) {
  if (!Array.isArray(values) || values.length !== length || !Array.from(values).every(Number.isFinite)) {
    throw new Error('Active finite-face variables must be dimensionally complete and finite.');
  }
}
/** Coordinate embedding only. No cam ratio, base fixation or roller no-slip
 * relation is introduced: base 6 + cam angle + roller angle stay independent.
 * A real compressive contact may eliminate the guide coordinate locally. */
export function embedCamFiniteFaceVelocity(face: Face, velocity: readonly number[]) {
  finite(velocity, 8);
  return [
    ...velocity.slice(0, 6),
    velocity[6],
    face.liftGradientMmPerRad[0] * velocity[6] + face.liftGradientMmPerRad[1] * velocity[7],
    velocity[7],
  ];
}
export function embedCamFiniteFaceAcceleration(
  face: Face,
  velocity: readonly number[],
  acceleration: readonly number[],
) {
  finite(velocity, 8);
  finite(acceleration, 8);
  const v = velocity.slice(6);
  const curve = dot(
    v,
    face.liftHessianMmPerRad2.map((row) => dot(row, v)),
  );
  return [
    ...acceleration.slice(0, 6),
    acceleration[6],
    dot(face.liftGradientMmPerRad, acceleration.slice(6)) + curve,
    acceleration[7],
  ];
}
export function restrictCamFiniteFaceCovector(face: Face, row: readonly number[]) {
  finite(row, 9);
  return [
    ...row.slice(0, 6),
    row[6] + row[7] * face.liftGradientMmPerRad[0],
    row[8] + row[7] * face.liftGradientMmPerRad[1],
  ];
}

/** Full real mass and bias in the local active-face coordinates. The second
 * derivative of the actual cut-plane closure contributes J_y * Hessian(y).
 * Omitting it would lose the contact curvature acceleration, even if every
 * rendered state lay on the correct face. This helper is NOT a unilateral
 * contact decision: its caller must check the reconstructed compressive force
 * and switch back to all nine velocities whenever the surface separates. */
export function evaluateCamFiniteFaceMass(
  project: Project,
  source: CamPhysicalPreparation,
  registry: CamContinuationRegistry,
  witness: CamContinuationWitness,
  camAngleRad: number,
  rollerAngleRad: number,
  baseRotation: UnitQuaternion,
  velocity: readonly number[],
  featureIndex = 0,
) {
  if (!isCamPhysicalPreparationCurrent(project, source)) {
    throw new Error('Finite-face mass requires the live original mass/source preparation.');
  }
  finite(velocity, 8);
  const face = evaluateCamFiniteFaceCoordinates(
    project,
    registry,
    witness,
    camAngleRad,
    rollerAngleRad,
    featureIndex,
  );
  if (face.sourceDigest !== source.sourceDigest) {
    throw new Error('The finite feature and actual mass source disagree.');
  }
  if (!face.finiteFaceInside) {
    throw new Error('The active contact left its real finite face or guide.');
  }
  const fullBodies = source.evaluateBodies!(face.state);
  const D = [[1, 0], [...face.liftGradientMmPerRad], [0, 1]];
  const H = face.liftHessianMmPerRad2;
  const units = ['rad', 'rad'] as const;
  const mapJacobian = (J: readonly Vec3[]) =>
    [0, 1].map((a) => [0, 1, 2].map((k) => J.reduce((sum, row, i) => sum + row[k] * D[i][a], 0)) as Vec3);
  const mapHessian = (hessian: readonly (readonly Vec3[])[], J: readonly Vec3[]) =>
    [0, 1].map((a) =>
      [0, 1].map(
        (b) =>
          [0, 1, 2].map(
            (k) =>
              hessian.reduce(
                (sum, row, i) =>
                  sum + row.reduce((total, value, j) => total + value[k] * D[i][a] * D[j][b], 0),
                0,
              ) +
              J[1][k] * H[a][b],
          ) as Vec3,
      ),
    );
  const bodies: BoardCoordinateKinematics[] = fullBodies.map((body) => ({
    ...body,
    coordinateUnits: units,
    linearJacobianFrameMmPerCoordinate: mapJacobian(body.linearJacobianFrameMmPerCoordinate),
    linearJacobianDerivativeFrameMmPerCoordinates2: mapHessian(
      body.linearJacobianDerivativeFrameMmPerCoordinates2,
      body.linearJacobianFrameMmPerCoordinate,
    ),
    angularJacobianFramePerCoordinate: mapJacobian(body.angularJacobianFramePerCoordinate),
    angularJacobianDerivativeFramePerCoordinates2: mapHessian(
      body.angularJacobianDerivativeFramePerCoordinates2,
      body.angularJacobianFramePerCoordinate,
    ),
  }));
  return {
    face,
    bodies,
    system: assembleBoardCoordinateMass(bodies, baseRotation, velocity),
    fullSystem: assembleBoardCoordinateMass(
      fullBodies,
      baseRotation,
      embedCamFiniteFaceVelocity(face, velocity),
    ),
    sourceDigest: source.sourceDigest,
    sourcePartIds: [...source.sourcePartIds],
    coordinateEmbedding: D,
    velocityReduced: [...velocity],
    physicalPassed: false as const,
    scope:
      'Local real finite-face coordinate embedding only: actual mass, source gravity, full free base and independent cam/roller angles, with analytic guide Jacobian and Hessian. No compressive force, active-contact interval, whole-cycle or production acceptance.',
  };
}

/** Recover the omitted normal reaction from the ORIGINAL nine-coordinate
 * momentum equation, including guide curvature acceleration and every ground
 * impulse. This is local algebra only. A caller must bind its own solved
 * response/real contact rows and prove the trajectory before using the result.
 * Tensile or unresolved reactions never authorize keeping the surfaces joined. */
export function reconstructCamFiniteFaceReaction(
  mass: ReturnType<typeof evaluateCamFiniteFaceMass>,
  finalReducedVelocity: readonly number[],
  durationSec: number,
  externalForce: readonly number[],
  groundResponses: readonly { contact: FloatingContactConstraint; impulseKgMmPerSec: readonly number[] }[],
) {
  const normalRow = mass.face.normalJacobian;
  finite(finalReducedVelocity, 8);
  finite(externalForce, 9);
  finite(normalRow, 9);
  if (!Number.isFinite(durationSec) || durationSec <= 0 || normalRow[7] === 0) {
    throw new Error('Finite-face reaction needs a positive duration and the real non-singular guide normal.');
  }
  const acceleration = embedCamFiniteFaceAcceleration(
    mass.face,
    mass.velocityReduced,
    finalReducedVelocity.map((v, i) => (v - mass.velocityReduced[i]) / durationSec),
  );
  const matrix = mass.fullSystem.matrix;
  for (const response of groundResponses) {
    if (response.contact.kind !== 'ground' || !response.contact.tangentJacobianPair) {
      throw new Error('Only actual ground responses belong in the ground force sum.');
    }
    finite(response.impulseKgMmPerSec, 3);
    finite(response.contact.normalJacobian, 9);
    response.contact.tangentJacobianPair.forEach((row) => finite(row, 9));
  }
  const terms = matrix.map((row, i) => [
    ...row.map((value, j) => [value, acceleration[j]]),
    [mass.fullSystem.biasForce[i]],
    [-mass.fullSystem.gravityForce[i]],
    [-externalForce[i]],
    ...groundResponses.flatMap(({ contact, impulseKgMmPerSec }) =>
      [contact.normalJacobian, ...contact.tangentJacobianPair!].map((r, j) => [
        -r[i],
        impulseKgMmPerSec[j],
        1 / durationSec,
      ]),
    ),
  ]);
  const residual = terms.map(preciseSumProducts);
  const normalForce = residual[7] / normalRow[7];
  const reconstruction = residual.map((v, i) => v - normalRow[i] * normalForce);
  const factor = 128 * Number.EPSILON * (9 + 3 * groundResponses.length + 4);
  const roundoff = terms.map(
    (row, i) =>
      factor *
      (row.reduce((sum, term) => sum + Math.abs(term.reduce((product, x) => product * x, 1)), 0) +
        Math.abs(normalRow[i] * normalForce)),
  );
  const normalRoundoff = roundoff[7] / Math.abs(normalRow[7]);
  if (![normalForce, normalRoundoff, ...reconstruction, ...roundoff].every(Number.isFinite)) {
    throw new Error('Finite-face reaction or its reconstruction cannot be represented.');
  }
  const reconstructed = reconstruction.every((value, i) => Math.abs(value) <= roundoff[i]);
  const status = !reconstructed
    ? 'unresolved'
    : normalForce > normalRoundoff
      ? 'compressive'
      : normalForce < -normalRoundoff
        ? 'separating'
        : 'unresolved';
  return {
    status,
    normalForceKgMmPerSec2: normalForce,
    normalForceRoundoffKgMmPerSec2: normalRoundoff,
    reconstruction,
    reconstructionRoundoff: roundoff,
    physicalPassed: false as const,
    scope:
      'Original full momentum/curvature balance only. Positive resolved normal force is necessary but not sufficient for an active contact interval. Tensile and unresolved reactions cannot hold a cam and roller together.',
  };
}
