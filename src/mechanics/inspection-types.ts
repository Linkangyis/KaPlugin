import type {Diagnostic, Vec3} from '../core/types';
import type {ConnectionInspection} from '../manufacturing/connection-inspection';
import type {MechanismRecord} from './model';

export interface MechanismConstructionEvidence {
  check: 'part' | 'generated-module' | 'body-glue' | 'shaft' | 'motion-joint' | 'gear' | 'mesh' | 'slider-crank';
  entityId: string;
  status: 'passed' | 'failed' | 'incomplete';
  partIds: string[];
  details: Record<string, unknown>;
}
export interface MechanismConstructionReport {
  projectId: string;
  revision: number;
  mechanismId: string;
  /** Snapshot of the exact requested members; missing/old reports cannot add graph edges. */
  mechanismMembers?: Omit<MechanismRecord, 'id' | 'name'>;
  status: 'passed' | 'failed' | 'incomplete';
  diagnostics: Diagnostic[];
  evidence: MechanismConstructionEvidence[];
  elapsedMs: number;
  scope: string;
}
export interface MechanismConstructionOptions {
  signal?: AbortSignal;
  cancelled?: () => boolean;
  onProgress?: (ratio: number, message: string) => void;
  /** Explicit certification budget; exhaustion is incomplete, never passed. */
  maximumMeshIntervals?: number;
}
export interface ShaftWorldFrame {originMm: Vec3; axisUnit: Vec3; zeroDirectionUnit: Vec3}
export interface VerifiedMechanicsConnectionEdge {
  type: 'revolute-bearing' | 'axial-stop' | 'prismatic-guide' | 'gear-mesh' | 'fixed-glue';
  sourceId: string;
  partA: string;
  partB: string;
  /** Connectivity only: every non-fixed edge keeps its declared motion DOFs. */
  rigid: boolean;
}
export interface MechanismAssemblyConnections extends ConnectionInspection {
  status: 'passed' | 'failed' | 'incomplete';
  validMotionJointIds: string[];
  validGearMeshIds: string[];
  mechanicsEdges: VerifiedMechanicsConnectionEdge[];
  scope: string;
}
