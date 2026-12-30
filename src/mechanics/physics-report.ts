import type { MechanismLoadedDynamicsReport } from './planar-train-physics';
/** Preserve the numerical ledger and real IDs without retaining or serializing
 * the prepared material outlines. This boundary is also safe inside a Worker. */
export type PublicMechanismPhysicsReport = Omit<MechanismLoadedDynamicsReport, 'preparation'> & {
  preparation: null | {
    status: string;
    scope: string;
    reason?: string;
    rotorIds: string[];
    rotorPartIds: string[][];
    loadIds: string[];
    loadPartIds: string[][];
    unsupportedBodyIds: string[];
    constructionStatus: string;
    loadGeometryStatus?: string;
    frameEnvelopeStatus?: string;
    sourceDigest?: string;
    independentCoordinateCount?: number;
    constraintSourceJointIds?: string[];
    actualBodies?: { id: string; role: string; partIds: string[] }[];
  };
};
export function publicMechanismPhysicsReport(
  report: MechanismLoadedDynamicsReport,
): PublicMechanismPhysicsReport {
  const p = report.preparation;
  return {
    ...report,
    preparation: p
      ? {
          status: p.status,
          scope: p.scope,
          ...(p.reason ? { reason: p.reason } : {}),
          rotorIds: p.rotors.map((r) => r.id),
          rotorPartIds: p.rotors.map((r) => r.parts.map((p) => p.id)),
          loadIds: p.loads.map((l) => l.id),
          loadPartIds: p.loads.map((l) => [...l.rodParts, ...l.sliderParts].map((p) => p.id)),
          unsupportedBodyIds: [...p.unsupportedBodyIds],
          constructionStatus: p.construction.status,
          loadGeometryStatus: p.loadGeometryEvidence?.status,
          frameEnvelopeStatus: p.frameEnvelopeEvidence?.status,
        }
      : null,
  };
}
