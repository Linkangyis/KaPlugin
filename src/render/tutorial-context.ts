import type { AssemblyStep, Joint, Project, Vec3 } from '../core/types';

export interface TutorialConnection {
  jointId: string;
  movingPartId: string;
  targetPartId: string;
  /** Local coordinates, transformed by the renderer using each part's own pose. */
  movingAnchor: Vec3;
  targetAnchor: Vec3;
  type: Joint['type'];
}

export interface TutorialContext {
  activePartIds: string[];
  contextPartIds: string[];
  connections: TutorialConnection[];
  /** Independently render these details with just their receiving piece held still. */
  internalConnections: TutorialConnection[];
  /** Display displacement in world millimetres; zero means no known installation path. */
  offsets: Record<string, Vec3>;
}

type Order = readonly [group: number, part: number];
const before = (a: Order, b: Order) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

function displayOffset(step?: AssemblyStep): Vec3 {
  if (
    !step ||
    !Number.isFinite(step.distance) ||
    step.distance <= 0 ||
    !step.direction.every(Number.isFinite)
  ) {
    return [0, 0, 0];
  }
  const length = Math.hypot(...step.direction);
  if (length < 1e-9) {
    return [0, 0, 0];
  }
  // Limit visual separation without replacing an authored insertion direction.
  const scale = Math.min(50, step.distance) / length;
  return step.direction.map((value) => value * scale) as Vec3;
}

/**
 * Select only immediate, already available receiving parts for a tutorial card.
 * Active-to-active joints are separated for individual detail views: both pieces
 * move in an overview, so neither may be presented there as a stationary receiver.
 * A card for a subset can include earlier pieces of the same step/module as context.
 */
export function planTutorialContext(
  project: Project,
  activePartIds: string[],
  stepId?: string,
): TutorialContext {
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const active = [...new Set(activePartIds)].filter((id) => parts.has(id));
  const activeSet = new Set(active);
  const firstUse = new Map<string, Order>();
  const firstStep = new Map<string, AssemblyStep>();
  project.steps.forEach((step, stepIndex) =>
    step.partIds.forEach((id, partIndex) => {
      if (!firstUse.has(id)) {
        firstUse.set(id, [stepIndex, partIndex]);
        firstStep.set(id, step);
      }
    }),
  );
  const requestedIndex = stepId === undefined ? -1 : project.steps.findIndex((step) => step.id === stepId);
  const requested = requestedIndex < 0 ? undefined : project.steps[requestedIndex];
  const requestedParts = new Map(requested?.partIds.map((id, index) => [id, index]) || []);
  const moduleOrder = new Map<string, Order>();
  if (!project.steps.length) {
    project.modules.forEach((module, moduleIndex) => {
      // moduleId is authoritative; stale module.partIds must not attach other pieces.
      const members = project.parts.filter((part) => part.moduleId === module.id);
      const ids = [
        ...new Set([
          ...module.partIds.filter((id) => parts.get(id)?.moduleId === module.id),
          ...members.map((part) => part.id),
        ]),
      ];
      ids.forEach((id, index) => moduleOrder.set(id, [moduleIndex, index]));
    });
  }
  const movingOrder = (id: string): Order | undefined => {
    const requestedPartIndex = requestedParts.get(id);
    return requestedPartIndex !== undefined ? [requestedIndex, requestedPartIndex] : firstUse.get(id);
  };
  const isAvailable = (moving: string, target: string) => {
    if (project.steps.length) {
      const movingAt = movingOrder(moving);
      const targetAt = firstUse.get(target);
      // A piece absent from the assembly sequence is not implicitly completed.
      return !!movingAt && !!targetAt && before(targetAt, movingAt);
    }
    const movingAt = moduleOrder.get(moving);
    const targetAt = moduleOrder.get(target);
    // With no declared chronology, retain the explicit joint as context only.
    // The zero offset still avoids inventing an installation path.
    return !movingAt || !targetAt || before(targetAt, movingAt);
  };
  const connection = (joint: Joint, movingPartId: string): TutorialConnection => {
    const a = movingPartId === joint.partA;
    return {
      jointId: joint.id,
      movingPartId,
      targetPartId: a ? joint.partB : joint.partA,
      movingAnchor: [...(a ? joint.anchorA : joint.anchorB)],
      targetAnchor: [...(a ? joint.anchorB : joint.anchorA)],
      type: joint.type,
    };
  };
  const connections: TutorialConnection[] = [];
  const internalConnections: TutorialConnection[] = [];
  const context = new Set<string>();
  for (const joint of project.joints) {
    const a = activeSet.has(joint.partA);
    const b = activeSet.has(joint.partB);
    if (!parts.has(joint.partA) || !parts.has(joint.partB)) {
      continue;
    }
    if (a && b) {
      const orderA = project.steps.length ? movingOrder(joint.partA) : moduleOrder.get(joint.partA);
      const orderB = project.steps.length ? movingOrder(joint.partB) : moduleOrder.get(joint.partB);
      if (orderA && orderB) {
        if (before(orderA, orderB)) {
          internalConnections.push(connection(joint, joint.partB));
        } else if (before(orderB, orderA)) {
          internalConnections.push(connection(joint, joint.partA));
        }
      }
      continue;
    }
    if (a === b) {
      continue;
    }
    const movingPartId = a ? joint.partA : joint.partB;
    const targetPartId = a ? joint.partB : joint.partA;
    if (!isAvailable(movingPartId, targetPartId)) {
      continue;
    }
    connections.push(connection(joint, movingPartId));
    context.add(targetPartId);
  }
  const offsets: Record<string, Vec3> = {};
  for (const id of active) {
    offsets[id] = displayOffset(requestedParts.has(id) ? requested : firstStep.get(id));
  }
  return {
    activePartIds: active,
    contextPartIds: project.parts.filter((part) => context.has(part.id)).map((part) => part.id),
    connections,
    internalConnections,
    offsets,
  };
}
