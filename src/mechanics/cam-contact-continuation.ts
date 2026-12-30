import { localToWorld } from '../core/geometry';
import type { Part, Project, Vec3 } from '../core/types';
import {
  isCamPhysicalPreparationCurrent,
  type CamPhysicalPreparation,
  type CamPhysicalState,
} from './g2-cam-physical-preparation';
import {
  createCamMaterialBoundaries,
  queryCamMaterialContacts,
  queryCamTrialMaterialContacts,
  certifyCamMaterialInterval,
  type CamBoundaryContact,
  type CamMaterialBoundaryRegistry,
} from './g2-cam-material-boundaries';
import {
  compileMovingBoardBoundary,
  rebaseMovingBoardBoundaries,
  boardPointFrame,
  certifyMovingBoardAnalyticPath,
  type MovingBoardBoundary,
  type MixedBoundaryPose,
} from './mixed-board-boundaries';
import { boardMotionPointBounds } from './board-motion-bounds';
import {
  coordinateExpression as expression,
  compileBoardCoordinatePath,
  sampleBoardCoordinatePath,
  boundBoardCoordinatePath,
  type BoardCoordinatePath,
  type CoordinateExpression,
} from './board-coordinate-path';

/** Geometric evidence only. It never authorizes a force operator. A stepper
 * must privately bind its actual first reaction, unmodified drift, complete
 * ground certificate and second half-kick before using continuous force. */
export interface CamContinuationRegistry {
  kind: 'actual-cam-continuation-geometry';
  sourceDigest: string;
  sourcePartIds: readonly string[];
  physicalPassed: false;
}
export interface CamFiniteContactFeature {
  ownerPartId: string;
  incidentPartId: string;
  ownerBodyId: string;
  incidentBodyId: string;
  ownerEdgeIndex: number;
  incidentVertexIndex: number;
  ownerSide: 'a' | 'b';
  edgeStart: Vec3;
  edgeEnd: Vec3;
  normalInitialFrame: Vec3;
  incidentParticle: Vec3;
  faceMinimumZ: number;
  faceMaximumZ: number;
  positionRoundoffMm: number;
  normalRoundoff: number;
}
export interface CamContinuationWitness {
  kind: 'actual-cam-finite-feature-witness';
  sourceDigest: string;
  state: Readonly<CamPhysicalState>;
  contact: Readonly<CamBoundaryContact>;
  features: readonly CamFiniteContactFeature[];
  physicalPassed: false;
}
type Body = CamPhysicalPreparation['rigidBodies'][number];
type RegistryData = {
  source: CamPhysicalPreparation;
  material: CamMaterialBoundaryRegistry;
  boundaries: MovingBoardBoundary[];
  relative: Map<string, MovingBoardBoundary[]>;
  bodies: Map<string, Body>;
  parts: Map<string, Part>;
  outlines: Map<string, Vec3[]>;
};
const registries = new WeakMap<CamContinuationRegistry, RegistryData>();
const witnesses = new WeakMap<
  CamContinuationWitness,
  { registry: CamContinuationRegistry; data: RegistryData }
>();
const decisions = new WeakMap<object, { registry: CamContinuationRegistry; data: RegistryData }>();
const normalAdmissionMm = 1e-8;
const velocityTolerance = 1e-9;
const q = (s: CamPhysicalState) => [s.camAngleDeltaRad, s.followerDisplacementMm, s.rollerAngleDeltaRad];
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function lookup(project: Project, registry: CamContinuationRegistry) {
  const data = registries.get(registry);
  if (!data || !isCamPhysicalPreparationCurrent(project, data.source)) {
    throw new Error('Cam continuation geometry requires its fresh live actual source capability.');
  }
  return data;
}
function finite(values: readonly number[], length: number) {
  return Array.isArray(values) && values.length === length && Array.from(values).every(Number.isFinite);
}
function angle(body: Body, state: CamPhysicalState) {
  const values = q(state);
  return body.motion.operations.reduce(
    (sum, op) => sum + (op.kind === 'rotate-z' ? op.direction * values[op.coordinate] : 0),
    0,
  );
}
function turn(point: Vec3, a: number): Vec3 {
  return [
    Math.cos(a) * point[0] - Math.sin(a) * point[1],
    Math.sin(a) * point[0] + Math.cos(a) * point[1],
    point[2],
  ];
}

export function createCamContinuationGeometry(
  project: Project,
  source: CamPhysicalPreparation,
): CamContinuationRegistry {
  if (!isCamPhysicalPreparationCurrent(project, source) || !source.sourceDigest || !source.contactSource) {
    throw new Error('Cam continuation needs the original independent source preparation.');
  }
  const boundaries = source.rigidBodies.flatMap((body) =>
    body.parts.map((part) =>
      compileMovingBoardBoundary(body.id, part, {
        kind: 'chain',
        coordinateUnits: body.motion.coordinateUnits,
        operations: body.motion.operations,
      }),
    ),
  );
  const registry: CamContinuationRegistry = freeze({
    kind: 'actual-cam-continuation-geometry',
    sourceDigest: source.sourceDigest,
    sourcePartIds: [...source.sourcePartIds],
    physicalPassed: false,
  });
  const parts = new Map(
    source.rigidBodies.flatMap((body) => body.parts.map((part) => [part.id, part] as const)),
  );
  const outlines = new Map(
    [...parts.values()].map((part) => [
      part.id,
      freeze(part.outline.map((xy) => localToWorld(part, [xy[0], xy[1], 0]))),
    ]),
  );
  registries.set(registry, {
    source,
    material: createCamMaterialBoundaries(project, source),
    boundaries,
    relative: new Map(),
    bodies: new Map(source.rigidBodies.map((body) => [body.id, body])),
    parts,
    outlines,
  });
  return registry;
}

/** Recover the finite EXTERIOR face and the other board's extruded polygon
 * vertex containing the query's real anchors. No query index, nominal cam
 * phase, circle normal, ideal lift or no-slip ratio is a persistent feature. */
function features(
  data: RegistryData,
  state: CamPhysicalState,
  row: CamBoundaryContact,
): CamFiniteContactFeature[] {
  const result: CamFiniteContactFeature[] = [];
  for (const side of ['a', 'b'] as const) {
    const ownerId = side === 'a' ? row.partA : row.partB;
    const incidentId = side === 'a' ? row.partB : row.partA;
    const owner = data.parts.get(ownerId)!;
    const incident = data.parts.get(incidentId)!;
    const ownerBody = data.bodies.get(side === 'a' ? row.bodyA : row.bodyB)!;
    const incidentBody = data.bodies.get(side === 'a' ? row.bodyB : row.bodyA)!;
    const anchor = (side === 'a' ? row.pointA : row.pointB).pointInitialFrameMm;
    const particle = (side === 'a' ? row.pointB : row.pointA).pointInitialFrameMm;
    const ring = data.outlines.get(ownerId)!;
    const other = data.outlines.get(incidentId)!;
    const origin = ring[0];
    const area = ring.reduce((sum, p, i) => {
      const next = ring[(i + 1) % ring.length];
      return sum + (p[0] - origin[0]) * (next[1] - origin[1]) - (p[1] - origin[1]) * (next[0] - origin[0]);
    }, 0);
    const orientation = Math.sign(area);
    if (!orientation) {
      continue;
    }
    let scale = 1;
    for (const points of [ring, other, [anchor, particle]]) {
      for (const point of points) {
        for (const value of point) {
          scale = Math.max(scale, Math.abs(value));
        }
      }
    }
    const positionRoundoffMm = 512 * Number.EPSILON * scale;
    const vertices = other.flatMap((p, index) =>
      Math.hypot(p[0] - particle[0], p[1] - particle[1]) <= positionRoundoffMm ? [index] : [],
    );
    if (!vertices.length) {
      continue;
    }
    for (let index = 0; index < ring.length; index++) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      if (!(length > 0)) {
        continue;
      }
      const tangent: Vec3 = [dx / length, dy / length, 0];
      const normal: Vec3 = [(orientation * dy) / length, (-orientation * dx) / length, 0];
      const relative = sub(anchor, a);
      const along = dot(relative, tangent);
      const distance = Math.abs(dot(relative, normal));
      if (
        distance > positionRoundoffMm ||
        along < -positionRoundoffMm ||
        along > length + positionRoundoffMm
      ) {
        continue;
      }
      const normalRoundoff = 512 * Number.EPSILON * Math.max(1, scale / length);
      if (normalRoundoff >= 1e-6) {
        continue;
      }
      const posedNormal = turn(normal, angle(ownerBody, state));
      const given = row.normalFrameAtoB.map((v) => v * (side === 'a' ? 1 : -1));
      if (Math.hypot(...posedNormal.map((v, i) => v - given[i])) > normalRoundoff) {
        continue;
      }
      const corners = [owner.outline[index], owner.outline[(index + 1) % ring.length]].flatMap((xy) =>
        [-owner.thickness / 2, owner.thickness / 2].map((z) => localToWorld(owner, [xy[0], xy[1], z])),
      );
      const faceMinimumZ = Math.min(...corners.map((p) => p[2]));
      const faceMaximumZ = Math.max(...corners.map((p) => p[2]));
      if (anchor[2] < faceMinimumZ - positionRoundoffMm || anchor[2] > faceMaximumZ + positionRoundoffMm) {
        continue;
      }
      for (const vertex of vertices) {
        const xy = incident.outline[vertex];
        const z = [-incident.thickness / 2, incident.thickness / 2].map(
          (z) => localToWorld(incident, [xy[0], xy[1], z])[2],
        );
        if (
          particle[2] < Math.min(...z) - positionRoundoffMm ||
          particle[2] > Math.max(...z) + positionRoundoffMm
        ) {
          continue;
        }
        result.push({
          ownerPartId: ownerId,
          incidentPartId: incidentId,
          ownerBodyId: ownerBody.id,
          incidentBodyId: incidentBody.id,
          ownerEdgeIndex: index,
          incidentVertexIndex: vertex,
          ownerSide: side,
          edgeStart: [...a],
          edgeEnd: [...b],
          normalInitialFrame: normal,
          incidentParticle: [...particle],
          faceMinimumZ,
          faceMaximumZ,
          positionRoundoffMm,
          normalRoundoff,
        });
      }
    }
  }
  return result;
}

/** Each returned object is bound to this exact fresh source and query. Copies
 * and caller-fabricated anchor/feature records are not accepted later. */
export function captureCamContinuationWitnesses(
  project: Project,
  registry: CamContinuationRegistry,
  state: CamPhysicalState,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
): CamContinuationWitness[] {
  return capture(project, registry, state, base, false);
}
/** Unconsumed nonlinear force iterates may be on either side of the contact
 * plane. These are real finite-feature observations, never accepted poses.
 * The continuation certificate still requires the complete material path;
 * a trial witness cannot turn penetrating geometry into an accepted drift. */
export function captureCamTrialContinuationWitnesses(
  project: Project,
  registry: CamContinuationRegistry,
  state: CamPhysicalState,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
): CamContinuationWitness[] {
  return capture(project, registry, state, base, true);
}
function capture(
  project: Project,
  registry: CamContinuationRegistry,
  state: CamPhysicalState,
  base: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'> | undefined,
  trial: boolean,
): CamContinuationWitness[] {
  const data = lookup(project, registry);
  const query = trial
    ? queryCamTrialMaterialContacts(project, data.material, state, normalAdmissionMm, base)
    : queryCamMaterialContacts(project, data.material, state, normalAdmissionMm, base);
  return (trial ? [...query.contacts, ...query.penetrating] : query.contacts)
    .filter(
      (row) =>
        row.kind === 'cam-roller' &&
        row.gapMm >= (trial ? -normalAdmissionMm : -1e-10) &&
        row.gapMm <= normalAdmissionMm,
    )
    .map((row) => {
      const witness: CamContinuationWitness = freeze({
        kind: 'actual-cam-finite-feature-witness',
        sourceDigest: registry.sourceDigest,
        state: { ...state },
        contact: structuredClone(row),
        features: features(data, state, row),
        physicalPassed: false,
      });
      witnesses.set(witness, { registry, data });
      return witness;
    });
}

export interface CamContinuationEvidenceInput {
  previous: CamContinuationWitness;
  current: CamContinuationWitness;
  previousNormalImpulseKgMmPerSec: number;
  impulseRoundoffKgMmPerSec: number;
  driftVelocity: readonly number[];
  freeSecondVelocity: readonly number[];
}

/** No force/energy result is fabricated here. The supplied velocities and
 * reaction remain caller data until a private integrator binds its OWN exact
 * records. This certificate covers only the affine path between the witnesses;
 * it MUST NOT be borrowed for a different pre-repair drift or repair sweep. */
export function certifyCamContactContinuationGeometry(
  project: Project,
  registry: CamContinuationRegistry,
  input: CamContinuationEvidenceInput,
) {
  const data = lookup(project, registry);
  const a = witnesses.get(input.previous);
  const b = witnesses.get(input.current);
  const reject = (reason: string) => ({
    status: 'rejected' as const,
    geometryPassed: false as const,
    physicalPassed: false as const,
    requiresUnrepairedDrift: true as const,
    reason,
  });
  if (!a || !b || a.registry !== registry || b.registry !== registry || a.data !== data || b.data !== data) {
    return reject('Copied, foreign or fabricated actual-feature witness.');
  }
  if (
    !finite(input.driftVelocity, 9) ||
    !finite(input.freeSecondVelocity, 9) ||
    ![input.previousNormalImpulseKgMmPerSec, input.impulseRoundoffKgMmPerSec].every(Number.isFinite) ||
    input.impulseRoundoffKgMmPerSec < 0
  ) {
    return reject('Invalid actual reaction or complete nine-coordinate velocities.');
  }
  if (!(input.previousNormalImpulseKgMmPerSec > input.impulseRoundoffKgMmPerSec)) {
    return reject('No resolved prior positive normal reaction.');
  }
  const previous = input.previous;
  const current = input.current;
  if (previous.contact.partA !== current.contact.partA || previous.contact.partB !== current.contact.partB) {
    return reject('Different actual cam/roller material pair.');
  }
  const oldNormalVelocity = dot(previous.contact.normalJacobian, input.driftVelocity);
  const newNormalVelocity = dot(current.contact.normalJacobian, input.driftVelocity);
  const freeNormalVelocity = dot(current.contact.normalJacobian, input.freeSecondVelocity);
  if (Math.abs(oldNormalVelocity) > velocityTolerance) {
    return reject('Previous actual contact was not tangent within the original velocity threshold.');
  }
  if (!(freeNormalVelocity < -velocityTolerance)) {
    return reject('Actual free force permits separation; a continued compressive force is not certified.');
  }
  const shared = previous.features.flatMap((old) =>
    current.features
      .filter(
        (now) =>
          now.ownerPartId === old.ownerPartId &&
          now.incidentPartId === old.incidentPartId &&
          now.ownerEdgeIndex === old.ownerEdgeIndex &&
          now.incidentVertexIndex === old.incidentVertexIndex,
      )
      .map((now) => ({ old, now })),
  );
  if (!shared.length) {
    return reject('The original finite edge / extruded vertex feature changed.');
  }
  const from = q(previous.state);
  const to = q(current.state);
  let interval:
    | undefined
    | {
        ownerPartId: string;
        incidentPartId: string;
        ownerEdgeIndex: number;
        incidentVertexIndex: number;
        normalLowerBoundMm: number;
        normalUpperBoundMm: number;
        tangentLowerBoundMm: number;
        tangentUpperBoundMm: number;
        edgeLengthMm: number;
        minimumZMm: number;
        maximumZMm: number;
        curveErrorMm: number;
        positionRoundoffMm: number;
        certifiedFeatureIntervals: number;
      };
  for (const { old, now } of shared) {
    const roundoff = Math.max(old.positionRoundoffMm, now.positionRoundoffMm);
    if (
      Math.hypot(...sub(old.edgeStart, now.edgeStart)) > roundoff ||
      Math.hypot(...sub(old.edgeEnd, now.edgeEnd)) > roundoff ||
      Math.hypot(...sub(old.incidentParticle, now.incidentParticle)) > roundoff
    ) {
      continue;
    }
    let relative = data.relative.get(old.ownerBodyId);
    if (!relative) {
      relative = rebaseMovingBoardBoundaries(data.boundaries, old.ownerBodyId, data.source.coordinateUnits);
      data.relative.set(old.ownerBodyId, relative);
    }
    const incident = relative.find((boundary) => boundary.part.id === old.incidentPartId)!;
    if (incident.motion.kind !== 'chain' && incident.motion.kind !== 'fixed') {
      continue;
    }
    const edge = sub(old.edgeEnd, old.edgeStart);
    const length = Math.hypot(edge[0], edge[1]);
    const tangent: Vec3 = [edge[0] / length, edge[1] / length, 0];
    const pending = [{ a: from, b: to, depth: 0 }];
    let nmin = Infinity;
    let nmax = -Infinity;
    let tmin = Infinity;
    let tmax = -Infinity;
    let zmin = Infinity;
    let zmax = -Infinity;
    let curveError = 0;
    let certifiedFeatureIntervals = 0;
    let proved = true;
    // Subdivide this same observed geometric path when one isotropic chord
    // bound is too loose. This does not rerun physics, change h, add samples
    // in place of a proof, or enlarge the original contact/velocity budgets.
    while (pending.length) {
      const segment = pending.pop()!;
      const p0 = boardPointFrame(incident.motion, old.incidentParticle, segment.a);
      const p1 = boardPointFrame(incident.motion, old.incidentParticle, segment.b);
      const bound = boardMotionPointBounds(
        data.source.coordinateUnits,
        incident.motion.kind === 'chain' ? incident.motion.operations : [],
        old.incidentParticle,
        segment.a,
        segment.b,
      );
      const error = bound.chordDeviationMm + roundoff;
      const r0 = sub(p0, old.edgeStart);
      const r1 = sub(p1, old.edgeStart);
      const n0 = dot(r0, old.normalInitialFrame);
      const n1 = dot(r1, old.normalInitialFrame);
      const t0 = dot(r0, tangent);
      const t1 = dot(r1, tangent);
      const loN = Math.min(n0, n1) - error;
      const hiN = Math.max(n0, n1) + error;
      const loT = Math.min(t0, t1) - error;
      const hiT = Math.max(t0, t1) + error;
      const loZ = Math.min(p0[2], p1[2]) - error;
      const hiZ = Math.max(p0[2], p1[2]) + error;
      if (![loN, hiN, loT, hiT, loZ, hiZ, length].every(Number.isFinite)) {
        proved = false;
        break;
      }
      if (
        loN >= -normalAdmissionMm &&
        hiN <= normalAdmissionMm &&
        loT >= 0 &&
        hiT <= length &&
        loZ >= old.faceMinimumZ &&
        hiZ <= old.faceMaximumZ
      ) {
        nmin = Math.min(nmin, loN);
        nmax = Math.max(nmax, hiN);
        tmin = Math.min(tmin, loT);
        tmax = Math.max(tmax, hiT);
        zmin = Math.min(zmin, loZ);
        zmax = Math.max(zmax, hiZ);
        curveError = Math.max(curveError, bound.chordDeviationMm);
        certifiedFeatureIntervals++;
        continue;
      }
      if (
        segment.depth >= 8 ||
        Math.min(n0, n1) < -normalAdmissionMm - roundoff ||
        Math.max(n0, n1) > normalAdmissionMm + roundoff
      ) {
        proved = false;
        break;
      }
      const middle = segment.a.map((value, i) => value + (segment.b[i] - value) / 2);
      pending.push(
        { a: middle, b: segment.b, depth: segment.depth + 1 },
        { a: segment.a, b: middle, depth: segment.depth + 1 },
      );
    }
    if (!proved) {
      continue;
    }
    interval = {
      ownerPartId: old.ownerPartId,
      incidentPartId: old.incidentPartId,
      ownerEdgeIndex: old.ownerEdgeIndex,
      incidentVertexIndex: old.incidentVertexIndex,
      normalLowerBoundMm: nmin,
      normalUpperBoundMm: nmax,
      tangentLowerBoundMm: tmin,
      tangentUpperBoundMm: tmax,
      edgeLengthMm: length,
      minimumZMm: zmin,
      maximumZMm: zmax,
      curveErrorMm: curveError,
      positionRoundoffMm: roundoff,
      certifiedFeatureIntervals,
    };
    break;
  }
  if (!interval) {
    return reject(
      'No same real finite face contains the original incident material particle through the entire independent rad/mm/rad path.',
    );
  }
  const material = certifyCamMaterialInterval(project, data.material, previous.state, current.state);
  if (material.status !== 'passed') {
    return { ...reject('The complete original thick/holed material path is not certified.'), material };
  }
  const decision = freeze({
    status: 'certified' as const,
    geometryPassed: true as const,
    physicalPassed: false as const,
    requiresUnrepairedDrift: true as const,
    sourceDigest: registry.sourceDigest,
    sourcePartIds: [...registry.sourcePartIds],
    from: previous.state,
    to: current.state,
    normalAdmissionMm,
    velocityToleranceMmPerSec: velocityTolerance,
    interval,
    material,
    previousNormalImpulseKgMmPerSec: input.previousNormalImpulseKgMmPerSec,
    oldNormalVelocity,
    newNormalVelocity,
    freeNormalVelocity,
    scope:
      'Same actual exterior finite face and extruded incident vertex, independently transformed cam/lift/roller coordinates, analytic relative-frame whole-path B2 bounds and the full original holed/thick material certificate. Source-bound geometry only: not a solver capability, pre-repair path proof, ground certificate, impact chronology, force/energy result or production pass.',
  });
  decisions.set(decision, { registry, data });
  return decision;
}

export function isCamContinuationGeometryCurrent(
  project: Project,
  registry: CamContinuationRegistry,
  decision: object,
) {
  const record = decisions.get(decision);
  return Boolean(
    record &&
    record.registry === registry &&
    record.data === registries.get(registry) &&
    isCamPhysicalPreparationCurrent(project, record.data.source),
  );
}

export interface CamFiniteFaceCoordinatePath {
  kind: 'actual-cam-finite-face-coordinate-path';
  sourceDigest: string;
  sourcePartIds: readonly string[];
  coordinatePath: BoardCoordinatePath;
  feature: Readonly<CamFiniteContactFeature>;
  startFollowerCorrectionMm: number;
  finiteFeatureIntervals: number;
  physicalPassed: false;
}
const finitePaths = new WeakMap<
  CamFiniteFaceCoordinatePath,
  { registry: CamContinuationRegistry; data: RegistryData }
>();
/** Exact local differential of the same cut-plane equation used by the curve
 * compiler. Two free angles remain; this relation may constrain the guide only
 * while a dynamics operator separately verifies a compressive contact. */
export function evaluateCamFiniteFaceCoordinates(
  project: Project,
  registry: CamContinuationRegistry,
  previous: CamContinuationWitness,
  camAngleRad: number,
  rollerAngleRad: number,
  featureIndex = 0,
) {
  const data = lookup(project, registry);
  const record = witnesses.get(previous);
  const feature = previous.features[featureIndex];
  if (
    !record ||
    record.registry !== registry ||
    record.data !== data ||
    !Number.isSafeInteger(featureIndex) ||
    featureIndex < 0 ||
    !feature
  ) {
    throw new Error('Finite-face differential needs a live original feature.');
  }
  if (!Number.isFinite(camAngleRad) || !Number.isFinite(rollerAngleRad)) {
    throw new Error('Finite-face angles must be finite.');
  }
  const owner = data.bodies.get(feature.ownerBodyId)!;
  const incident = data.bodies.get(feature.incidentBodyId)!;
  const ownerCam = owner.role === 'cam';
  const direction = data.source.coordinates[2].axisFrameUnit[2];
  if (!((ownerCam && incident.role === 'roller') || (owner.role === 'roller' && incident.role === 'cam'))) {
    throw new Error('Finite-face differential needs a real cam/roller pair.');
  }
  const a = ownerCam ? camAngleRad : direction * rollerAngleRad;
  const b = ownerCam ? direction * rollerAngleRad : camAngleRad;
  const ownerPivot = ownerCam ? data.source.camAxisFrameMm! : data.source.rollerPinFrameMm!;
  const incidentPivot = ownerCam ? data.source.rollerPinFrameMm! : data.source.camAxisFrameMm!;
  const shift = ownerCam ? 1 : -1;
  const guide = data.source.guideAxisFrameUnit!;
  const n = turn(feature.normalInitialFrame, a);
  const jn: Vec3 = [-n[1], n[0], 0];
  const delta = sub(incidentPivot, ownerPivot);
  const edge = sub(feature.edgeStart, ownerPivot);
  const r = turn(sub(feature.incidentParticle, incidentPivot), b);
  const jr: Vec3 = [-r[1], r[0], 0];
  const denominator = shift * dot(n, guide);
  if (denominator === 0) {
    throw new Error('The real cut plane cannot determine guide displacement at this angle.');
  }
  const numerator = dot(feature.normalInitialFrame, edge) - dot(n, delta) - dot(n, r);
  const lift = numerator / denominator;
  const dx = shift * dot(jn, guide);
  const nx = -dot(jn, delta) - dot(jn, r);
  const nz = -dot(n, jr);
  const yx = (nx - dx * lift) / denominator;
  const yz = nz / denominator;
  const yxx = (dot(n, delta) + dot(n, r) + denominator * lift - 2 * dx * yx) / denominator;
  const yxz = (-dot(jn, jr) - dx * yz) / denominator;
  const yzz = dot(n, r) / denominator;
  const gradient = ownerCam ? [yx, direction * yz] : [yz, direction * yx];
  const hessian = ownerCam
    ? [
        [yxx, direction * yxz],
        [direction * yxz, yzz],
      ]
    : [
        [yzz, direction * yxz],
        [direction * yxz, yxx],
      ];
  const local = turn(
    [delta[0] + r[0] + shift * guide[0] * lift, delta[1] + r[1] + shift * guide[1] * lift, 0],
    -a,
  );
  const edgeVector = sub(feature.edgeEnd, feature.edgeStart);
  const length = Math.hypot(edgeVector[0], edgeVector[1]);
  const along = ((local[0] - edge[0]) * edgeVector[0] + (local[1] - edge[1]) * edgeVector[1]) / length;
  const z = feature.incidentParticle[2] + shift * guide[2] * lift;
  const limits = data.source.coordinates[1].limits!;
  if (![lift, ...gradient, ...hessian.flat(), along, z].every(Number.isFinite)) {
    throw new Error('Finite-face coordinates or derivatives cannot be represented.');
  }
  return {
    state: {
      camAngleDeltaRad: camAngleRad,
      followerDisplacementMm: lift,
      rollerAngleDeltaRad: rollerAngleRad,
    },
    liftGradientMmPerRad: gradient,
    liftHessianMmPerRad2: hessian,
    // g is invariant under the common rigid base transform. Derive its
    // covector from the SAME exact cut-plane equation as the mass embedding;
    // subtracting two rounded coincident anchors would add false base torque.
    normalJacobian: [0, 0, 0, 0, 0, 0, -denominator * gradient[0], denominator, -denominator * gradient[1]],
    finiteFaceInside:
      along >= -feature.positionRoundoffMm &&
      along <= length + feature.positionRoundoffMm &&
      z >= feature.faceMinimumZ - feature.positionRoundoffMm &&
      z <= feature.faceMaximumZ + feature.positionRoundoffMm &&
      lift >= limits[0] &&
      lift <= limits[1],
    alongMm: along,
    edgeLengthMm: length,
    sourceDigest: registry.sourceDigest,
    physicalPassed: false as const,
  };
}

/** First loss of the incident vertex's real supporting-plane inequality.
 * Every outer vertex participates. Relative angle follows the SAME frozen
 * first-force endpoint polynomial q0 + v0*t + .5*a*t²; this is event location,
 * not trial substepping or higher-precision integration. */
export function locateCamIncidentVertexEvent(
  project: Project,
  registry: CamContinuationRegistry,
  witness: CamContinuationWitness,
  initialReducedVelocity: readonly number[],
  halfVelocity: readonly number[],
  durationSec: number,
  featureIndex = 0,
) {
  const data = lookup(project, registry);
  const record = witnesses.get(witness);
  const feature = witness.features[featureIndex];
  if (!record || record.registry !== registry || record.data !== data || !feature) {
    throw new Error('Vertex event location requires a live actual finite feature.');
  }
  if (
    !finite(initialReducedVelocity, 8) ||
    !finite(halfVelocity, 8) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    throw new Error('Vertex event location needs the complete actual force stage.');
  }
  const ownerCam = data.bodies.get(feature.ownerBodyId)!.role === 'cam';
  const direction = data.source.coordinates[2].axisFrameUnit[2];
  const sign = ownerCam ? 1 : -1;
  const relative = sign * (direction * witness.state.rollerAngleDeltaRad - witness.state.camAngleDeltaRad);
  const speed = sign * (direction * initialReducedVelocity[7] - initialReducedVelocity[6]);
  const accelerationHalf =
    (sign *
      (direction * (halfVelocity[7] - initialReducedVelocity[7]) -
        (halfVelocity[6] - initialReducedVelocity[6]))) /
    durationSec;
  const endRelative = relative + speed * durationSec + accelerationHalf * durationSec * durationSec;
  const ownerPart = data.parts.get(feature.ownerPartId)!;
  const ring = data.outlines.get(feature.incidentPartId)!;
  const normal = feature.normalInitialFrame;
  const vertex = ring[feature.incidentVertexIndex];
  const events: {
    kind: 'incident-vertex-support-change';
    atSeconds: number;
    ownerPartId: string;
    incidentPartId: string;
    ownerEdgeIndex: number;
    ownerVertexIndices: number[];
    incidentEdgeIndex: number | null;
    oldVertexIndex: number;
    newVertexIndex: number;
    relativeAngleRad: number;
    gapAtRequestedEndMm: number;
    endpointWithinMaterialTolerance: boolean;
  }[] = [];
  const quadraticRoots = (displacement: number) => {
    if (accelerationHalf === 0) {
      return speed === 0 ? [] : [displacement / speed];
    }
    const discriminant = speed * speed + 4 * accelerationHalf * displacement;
    if (discriminant < 0) {
      return [];
    }
    const value = -0.5 * (speed + (speed >= 0 ? 1 : -1) * Math.sqrt(discriminant));
    return value === 0
      ? [-speed / (2 * accelerationHalf)]
      : [value / accelerationHalf, -displacement / value];
  };
  for (let index = 0; index < ring.length; index++) {
    if (index === feature.incidentVertexIndex) {
      continue;
    }
    const d = sub(ring[index], vertex);
    const length = Math.hypot(d[0], d[1]);
    if (!length) {
      continue;
    }
    const A = dot(normal, d);
    const B = dot(normal, [-d[1], d[0], 0]);
    const value = (angle: number) => A * Math.cos(angle) + B * Math.sin(angle);
    // A non-convex/non-supporting global feature needs a different material
    // event proof; never manufacture a normal cone from its bounding hull.
    if (value(relative) < -feature.positionRoundoffMm) {
      return null;
    }
    const root = Math.atan2(-A, B);
    const nearest = Math.floor((relative - root) / Math.PI);
    for (const k of [nearest - 1, nearest, nearest + 1, nearest + 2]) {
      const angle = root + k * Math.PI;
      for (const time of quadraticRoots(angle - relative)) {
        const endpointRoundoff =
          128 *
          Number.EPSILON *
          (Math.abs(relative) +
            Math.abs(angle) +
            Math.abs(speed * durationSec) +
            Math.abs(accelerationHalf * durationSec * durationSec));
        if (!(time > 0) || (time > durationSec && Math.abs(endRelative - angle) > endpointRoundoff)) {
          continue;
        }
        const derivative =
          (-A * Math.sin(angle) + B * Math.cos(angle)) * (speed + 2 * accelerationHalf * time);
        if (!(derivative < 0)) {
          continue;
        }
        const incidentEdgeIndex =
          (index + 1) % ring.length === feature.incidentVertexIndex
            ? index
            : (feature.incidentVertexIndex + 1) % ring.length === index
              ? feature.incidentVertexIndex
              : null;
        events.push({
          kind: 'incident-vertex-support-change',
          atSeconds: time,
          ownerPartId: feature.ownerPartId,
          incidentPartId: feature.incidentPartId,
          ownerEdgeIndex: feature.ownerEdgeIndex,
          ownerVertexIndices: [
            feature.ownerEdgeIndex,
            (feature.ownerEdgeIndex + 1) % ownerPart.outline.length,
          ],
          incidentEdgeIndex,
          oldVertexIndex: feature.incidentVertexIndex,
          newVertexIndex: index,
          relativeAngleRad: angle,
          gapAtRequestedEndMm: value(endRelative),
          endpointWithinMaterialTolerance: Math.abs(endRelative - angle) * length <= 1e-10,
        });
      }
    }
  }
  events.sort((a, b) => a.atSeconds - b.atSeconds);
  return events[0] ?? null;
}

/** Locate an actual finite owner-edge endpoint. Eliminating guide travel
 * leaves a scalar equation perpendicular to the REAL guide: the incident
 * vertex and owner endpoint must coincide in that projection. Interval jets
 * isolate the first root of the same frozen-force endpoint polynomial. */
export function locateCamOwnerEdgeEvent(
  project: Project,
  registry: CamContinuationRegistry,
  witness: CamContinuationWitness,
  initialReducedVelocity: readonly number[],
  halfVelocity: readonly number[],
  durationSec: number,
  featureIndex = 0,
) {
  const data = lookup(project, registry);
  const record = witnesses.get(witness);
  const feature = witness.features[featureIndex];
  if (
    !record ||
    record.registry !== registry ||
    record.data !== data ||
    !feature ||
    !finite(initialReducedVelocity, 8) ||
    !finite(halfVelocity, 8) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    throw new Error('Owner-edge event requires the live actual feature and complete frozen force stage.');
  }
  const e = expression;
  const c = e.constant;
  const t = e.parameter();
  const scale = (k: number, v: CoordinateExpression) => e.multiply(c(k), v);
  const sum = e.add;
  const minus = (a: CoordinateExpression, b: CoordinateExpression) => sum(a, e.negate(b));
  const angle = (start: number, index: number) =>
    sum(
      c(start),
      sum(
        scale(initialReducedVelocity[index] * durationSec, t),
        scale((halfVelocity[index] - initialReducedVelocity[index]) * durationSec, e.multiply(t, t)),
      ),
    );
  const cam = angle(witness.state.camAngleDeltaRad, 6);
  const roller = scale(
    data.source.coordinates[2].axisFrameUnit[2],
    angle(witness.state.rollerAngleDeltaRad, 7),
  );
  const ownerCam = data.bodies.get(feature.ownerBodyId)!.role === 'cam';
  const ownerAngle = ownerCam ? cam : roller;
  const incidentAngle = ownerCam ? roller : cam;
  const ownerPivot = ownerCam ? data.source.camAxisFrameMm! : data.source.rollerPinFrameMm!;
  const incidentPivot = ownerCam ? data.source.rollerPinFrameMm! : data.source.camAxisFrameMm!;
  const guide = data.source.guideAxisFrameUnit!;
  const perpendicular: Vec3 = [guide[1], -guide[0], 0];
  const particle = sub(feature.incidentParticle, incidentPivot);
  const axisDelta = sub(incidentPivot, ownerPivot);
  const edgeVector = sub(feature.edgeEnd, feature.edgeStart);
  const edgeLength = Math.hypot(edgeVector[0], edgeVector[1]);
  const tangent: Vec3 = [edgeVector[0] / edgeLength, edgeVector[1] / edgeLength, 0];
  const projection = (v: Vec3, a: CoordinateExpression) =>
    sum(scale(dot(perpendicular, v), e.cos(a)), scale(dot(perpendicular, [-v[1], v[0], 0]), e.sin(a)));
  const common = sum(c(dot(perpendicular, axisDelta)), projection(particle, incidentAngle));
  const count = data.parts.get(feature.ownerPartId)!.outline.length;
  const events: {
    kind: 'owner-edge-end';
    atSeconds: number;
    ownerPartId: string;
    incidentPartId: string;
    ownerEdgeIndex: number;
    newOwnerEdgeIndex: number;
    ownerVertexIndex: number;
    incidentVertexIndex: number;
    side: 'start' | 'end';
    incidentAdjacentEdgeIndices: number[];
    endpointWithinMaterialTolerance: boolean;
  }[] = [];
  for (const side of ['start', 'end'] as const) {
    const endpoint = side === 'start' ? feature.edgeStart : feature.edgeEnd;
    const ownerLever = sub(endpoint, ownerPivot);
    const expressionPath = compileBoardCoordinatePath(
      ['mm', 'rad', 'rad'],
      [minus(common, projection(ownerLever, ownerAngle)), ownerAngle, incidentAngle],
    );
    const at = (u: number) => sampleBoardCoordinatePath(expressionPath, u);
    const pending = [{ a: 0, b: 1, depth: 0 }];
    let examined = 0;
    let root: number | undefined;
    const K = (u: number) => dot(perpendicular, turn(tangent, at(u).coordinates[1]));
    while (pending.length && ++examined <= 512) {
      const segment = pending.pop()!;
      const bounds = boundBoardCoordinatePath(expressionPath, segment.a, segment.b);
      const range = bounds.coordinateBounds[0];
      if (range[0] > 0 || range[1] < 0) {
        continue;
      }
      const left = at(segment.a);
      const right = at(segment.b);
      const derivative = bounds.firstBounds[0];
      const monotone = derivative[0] > 0 || derivative[1] < 0;
      if (monotone) {
        const sign = side === 'start' ? 1 : -1;
        if ((sign * left.first[0]) / K(segment.a) >= 0) {
          continue;
        }
        let a = segment.a;
        let b = segment.b;
        let fa = left.coordinates[0];
        const fb = right.coordinates[0];
        if (fa * fb > 0) {
          if (segment.b === 1 && Math.abs(fb / K(1)) <= feature.positionRoundoffMm) {
            root = 1;
            break;
          }
          continue;
        }
        for (let iteration = 0; iteration < 64; iteration++) {
          const middle = a + (b - a) / 2;
          if (middle === a || middle === b) {
            break;
          }
          const fm = at(middle).coordinates[0];
          if (Math.abs(fm / K(middle)) <= feature.positionRoundoffMm / 8) {
            a = b = middle;
            break;
          }
          if (fa <= 0 === fm <= 0) {
            a = middle;
            fa = fm;
          } else {
            b = middle;
          }
        }
        root = a + (b - a) / 2;
        break;
      }
      if (segment.depth >= 24) {
        continue;
      }
      const middle = segment.a + (segment.b - segment.a) / 2;
      pending.push(
        { a: middle, b: segment.b, depth: segment.depth + 1 },
        { a: segment.a, b: middle, depth: segment.depth + 1 },
      );
    }
    if (root === undefined || root <= 0) {
      continue;
    }
    const end = at(1);
    const hit = at(root);
    const travel =
      Math.abs(end.coordinates[1] - hit.coordinates[1]) * Math.hypot(ownerLever[0], ownerLever[1]) +
      Math.abs(end.coordinates[2] - hit.coordinates[2]) * Math.hypot(particle[0], particle[1]);
    events.push({
      kind: 'owner-edge-end',
      atSeconds: root * durationSec,
      ownerPartId: feature.ownerPartId,
      incidentPartId: feature.incidentPartId,
      ownerEdgeIndex: feature.ownerEdgeIndex,
      newOwnerEdgeIndex: (feature.ownerEdgeIndex + (side === 'start' ? -1 : 1) + count) % count,
      ownerVertexIndex: (feature.ownerEdgeIndex + (side === 'start' ? 0 : 1)) % count,
      incidentVertexIndex: feature.incidentVertexIndex,
      side,
      incidentAdjacentEdgeIndices: [
        feature.incidentVertexIndex,
        (feature.incidentVertexIndex - 1 + data.parts.get(feature.incidentPartId)!.outline.length) %
          data.parts.get(feature.incidentPartId)!.outline.length,
      ],
      endpointWithinMaterialTolerance: travel <= 1e-10,
    });
  }
  events.sort((a, b) => a.atSeconds - b.atSeconds);
  return events[0] ?? null;
}
/** Parametrize ONE real active face/vertex contact, with independently chosen
 * cam and roller angles. The guide displacement solves that actual plane
 * equation. This is not a lift recipe, no-slip roller law, binding joint or
 * authority to keep an unloading contact closed. A dynamics caller must prove
 * compressive force, chronology and work separately before consuming it. */
export function createCamFiniteFaceCoordinatePath(
  project: Project,
  registry: CamContinuationRegistry,
  previous: CamContinuationWitness,
  toCamAngleRad: number,
  toRollerAngleRad: number,
  featureIndex = 0,
): CamFiniteFaceCoordinatePath {
  const data = lookup(project, registry);
  const record = witnesses.get(previous);
  if (!record || record.registry !== registry || record.data !== data) {
    throw new Error('Finite-face path needs the live original contact witness.');
  }
  if (
    !Number.isFinite(toCamAngleRad) ||
    !Number.isFinite(toRollerAngleRad) ||
    !Number.isSafeInteger(featureIndex) ||
    featureIndex < 0 ||
    !previous.features[featureIndex]
  ) {
    throw new Error('Finite-face path needs actual angles and an existing finite feature.');
  }
  const feature = previous.features[featureIndex];
  const owner = data.bodies.get(feature.ownerBodyId)!;
  const incident = data.bodies.get(feature.incidentBodyId)!;
  if (!(
    (owner.role === 'cam' && incident.role === 'roller') ||
    (owner.role === 'roller' && incident.role === 'cam')
  )) {
    throw new Error('Only a real cam/roller finite feature can supply this coordinate path.');
  }
  const e = expression;
  const c = e.constant;
  const t = e.parameter();
  const scaled = (k: number, a: CoordinateExpression) => e.multiply(c(k), a);
  const minus = (a: CoordinateExpression, b: CoordinateExpression) => e.add(a, e.negate(b));
  const cam = e.add(
    c(previous.state.camAngleDeltaRad),
    scaled(toCamAngleRad - previous.state.camAngleDeltaRad, t),
  );
  const roller = e.add(
    c(previous.state.rollerAngleDeltaRad),
    scaled(toRollerAngleRad - previous.state.rollerAngleDeltaRad, t),
  );
  const rollerDirection = data.source.coordinates[2].axisFrameUnit[2];
  const ownerCam = owner.role === 'cam';
  const ownerAngle = ownerCam ? cam : scaled(rollerDirection, roller);
  const incidentAngle = ownerCam ? scaled(rollerDirection, roller) : cam;
  const ownerPivot = ownerCam ? data.source.camAxisFrameMm! : data.source.rollerPinFrameMm!;
  const incidentPivot = ownerCam ? data.source.rollerPinFrameMm! : data.source.camAxisFrameMm!;
  const shift = ownerCam ? 1 : -1;
  const guide = data.source.guideAxisFrameUnit!;
  const normal = feature.normalInitialFrame;
  const axisDelta = sub(incidentPivot, ownerPivot);
  const edge = sub(feature.edgeStart, ownerPivot);
  const particle = sub(feature.incidentParticle, incidentPivot);
  const relativeAngle = minus(incidentAngle, ownerAngle);
  const cos = e.cos(ownerAngle);
  const sin = e.sin(ownerAngle);
  const relativeCos = e.cos(relativeAngle);
  const relativeSin = e.sin(relativeAngle);
  const nx = minus(scaled(normal[0], cos), scaled(normal[1], sin));
  const ny = e.add(scaled(normal[0], sin), scaled(normal[1], cos));
  const relativeParticleX = minus(scaled(particle[0], relativeCos), scaled(particle[1], relativeSin));
  const relativeParticleY = e.add(scaled(particle[0], relativeSin), scaled(particle[1], relativeCos));
  const axisDot = e.add(scaled(axisDelta[0], nx), scaled(axisDelta[1], ny));
  const particleDot = e.add(scaled(normal[0], relativeParticleX), scaled(normal[1], relativeParticleY));
  const denominator = scaled(shift, e.add(scaled(guide[0], nx), scaled(guide[1], ny)));
  const lift = e.divide(minus(c(dot(normal, edge)), e.add(axisDot, particleDot)), denominator);
  const coordinatePath = compileBoardCoordinatePath(data.source.coordinateUnits, [cam, lift, roller]);
  // Tangential and thickness coordinates in the owner's REAL source frame.
  // The owner-normal equation above is identically zero algebraically.
  const relativeGuideX = e.add(scaled(guide[0], cos), scaled(guide[1], sin));
  const relativeGuideY = minus(scaled(guide[1], cos), scaled(guide[0], sin));
  const relativeX = minus(
    e.add(
      e.add(scaled(axisDelta[0], cos), scaled(axisDelta[1], sin)),
      e.add(relativeParticleX, scaled(shift, e.multiply(relativeGuideX, lift))),
    ),
    c(edge[0]),
  );
  const relativeY = minus(
    e.add(
      minus(scaled(axisDelta[1], cos), scaled(axisDelta[0], sin)),
      e.add(relativeParticleY, scaled(shift, e.multiply(relativeGuideY, lift))),
    ),
    c(edge[1]),
  );
  const edgeVector = sub(feature.edgeEnd, feature.edgeStart);
  const length = Math.hypot(edgeVector[0], edgeVector[1]);
  const along = e.add(scaled(edgeVector[0] / length, relativeX), scaled(edgeVector[1] / length, relativeY));
  const z = e.add(c(feature.incidentParticle[2]), scaled(shift * guide[2], lift));
  const projection = compileBoardCoordinatePath(['mm', 'mm'], [along, z]);
  const limits = data.source.coordinates[1].limits!;
  const pending = [{ a: 0, b: 1, depth: 0 }];
  let finiteFeatureIntervals = 0;
  while (pending.length) {
    const segment = pending.pop()!;
    const projectionBound = boundBoardCoordinatePath(projection, segment.a, segment.b);
    const p = projectionBound.coordinateBounds.map((range) => [...range] as [number, number]);
    const q = boundBoardCoordinatePath(coordinatePath, segment.a, segment.b).coordinateBounds;
    // Natural interval expressions lose correlations at an exactly reached
    // endpoint. A signed derivative bound proves monotonicity over the WHOLE
    // interval; then its actual endpoint extrema suffice, with the existing
    // source-coordinate roundoff. No extra subdivision or wider tolerance.
    for (let i = 0; i < p.length; i++) {
      if (projectionBound.firstBounds[i][0] >= 0 || projectionBound.firstBounds[i][1] <= 0) {
        const a = sampleBoardCoordinatePath(projection, segment.a).coordinates[i];
        const b = sampleBoardCoordinatePath(projection, segment.b).coordinates[i];
        p[i] = [Math.min(a, b) - feature.positionRoundoffMm, Math.max(a, b) + feature.positionRoundoffMm];
      }
    }
    if (
      p[0][0] >= -feature.positionRoundoffMm &&
      p[0][1] <= length + feature.positionRoundoffMm &&
      p[1][0] >= feature.faceMinimumZ - feature.positionRoundoffMm &&
      p[1][1] <= feature.faceMaximumZ + feature.positionRoundoffMm &&
      q[1][0] >= limits[0] &&
      q[1][1] <= limits[1]
    ) {
      finiteFeatureIntervals++;
      continue;
    }
    if (segment.depth >= 10) {
      throw Object.assign(
        new Error(
          'The analytic contact leaves its finite cut face, thickness or real guide domain; a feature/stop event is required.',
        ),
        {
          details: {
            parameterRange: [segment.a, segment.b],
            projectionBounds: p,
            coordinateBounds: q,
            edgeLengthMm: length,
            faceZ: [feature.faceMinimumZ, feature.faceMaximumZ],
            guideLimits: limits,
          },
        },
      );
    }
    const middle = (segment.a + segment.b) / 2;
    pending.push(
      { a: middle, b: segment.b, depth: segment.depth + 1 },
      { a: segment.a, b: middle, depth: segment.depth + 1 },
    );
  }
  const start = sampleBoardCoordinatePath(coordinatePath, 0).coordinates;
  const path: CamFiniteFaceCoordinatePath = freeze({
    kind: 'actual-cam-finite-face-coordinate-path',
    sourceDigest: registry.sourceDigest,
    sourcePartIds: [...registry.sourcePartIds],
    coordinatePath,
    feature: structuredClone(feature),
    startFollowerCorrectionMm: start[1] - previous.state.followerDisplacementMm,
    finiteFeatureIntervals,
    physicalPassed: false,
  });
  finitePaths.set(path, { registry, data });
  return path;
}
/** All source material still has to pass, including holes, other faces and
 * every board outside the chosen contact. The finite plane alone cannot
 * authorize an infinite edge extension or discard the rest of the product. */
export function certifyCamFiniteFaceMaterialPath(
  project: Project,
  registry: CamContinuationRegistry,
  path: CamFiniteFaceCoordinatePath,
) {
  const data = lookup(project, registry);
  const record = finitePaths.get(path);
  if (!record || record.registry !== registry || record.data !== data) {
    throw new Error('Actual finite-face material proof requires its live same-source path.');
  }
  let relative = data.relative.get(path.feature.ownerBodyId);
  if (!relative) {
    relative = rebaseMovingBoardBoundaries(
      data.boundaries,
      path.feature.ownerBodyId,
      data.source.coordinateUnits,
    );
    data.relative.set(path.feature.ownerBodyId, relative);
  }
  return {
    ...certifyMovingBoardAnalyticPath(relative, path.coordinatePath),
    sourceDigest: registry.sourceDigest,
    finiteFeatureIntervals: path.finiteFeatureIntervals,
    physicalPassed: false as const,
  };
}
