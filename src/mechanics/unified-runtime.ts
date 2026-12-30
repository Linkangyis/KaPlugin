import type { Project } from '../core/types';
import { EditorError } from '../core/types';
import { G2_MEMBER_FIELDS } from './g2-model';
import {
  prepareG2Runtime,
  prepareIsolatedG2Runtime,
  invalidateG2RuntimeCache,
  type G2PartMotion,
  type G2PivotMotion,
  type G2RuntimeSample,
  type PreparedG2Runtime,
} from './g2-runtime';
import {
  prepareMechanismRuntime,
  prepareIsolatedMechanismRuntime,
  invalidateMechanismRuntimeCache,
  type MechanismRuntimeSample,
  type PreparedMechanismRuntime,
  type MechanismPartMotion,
  type MechanismPivotMotion,
} from './runtime';
import {
  prepareComposedRuntime,
  prepareIsolatedComposedRuntime,
  invalidateComposedRuntimeCache,
  mechanismIsComposed,
  type PreparedComposedRuntime,
  type ComposedRuntimeSample,
  type DerivedMechanismBoundaryInput,
} from './composed-runtime';

/** Shared UI/media boundary. A finite rack keeps a finite interval, never a
 * fabricated repeat cycle. Geometry and motion remain owned by their solvers. */
export interface UnifiedMechanismSample extends Omit<MechanismRuntimeSample, 'fullPoseRepeatInputTurns'> {
  fullPoseRepeatInputTurns: string | null;
  inputWorkingRangeRad?: [number, number] | null;
  /** A cam drive cycle need not repeat the roller's complete material pose. */
  driveCycleInputTurns?: string | null;
  members?: G2RuntimeSample['members'];
  rack?: G2RuntimeSample['rack'];
  camFollower?: G2RuntimeSample['camFollower'];
  boundaryInputs?: DerivedMechanismBoundaryInput[];
}
export interface UnifiedMechanismRuntime extends Omit<
  PreparedMechanismRuntime,
  'sample' | 'sampleAtInputAngle' | 'reset' | 'describeMotion' | 'describePivots'
> {
  readonly inputWorkingRangeRad?: [number, number] | null;
  sample(timeSec: number): UnifiedMechanismSample;
  sampleAtInputAngle(
    inputAngleDeltaRad: number,
    inputAngularVelocityRadPerSec?: number,
    timeSec?: number,
  ): UnifiedMechanismSample;
  reset(): UnifiedMechanismSample;
  describeMotion(): readonly (MechanismPartMotion | G2PartMotion)[];
  describePivots(): readonly (MechanismPivotMotion | G2PivotMotion)[];
}
export function mechanismUsesG2(project: Project, mechanismId: string): boolean {
  const mechanism = project.mechanics?.mechanisms.find((m) => m.id === mechanismId);
  if (!mechanism) {
    throw new EditorError('MECHANISM_NOT_FOUND', '工程没有所请求的真实机构记录');
  }
  return G2_MEMBER_FIELDS.some((field) => (mechanism[field]?.length ?? 0) > 0);
}
function adapt(runtime: PreparedG2Runtime | PreparedComposedRuntime): UnifiedMechanismRuntime {
  const sample = (value: G2RuntimeSample | ComposedRuntimeSample): UnifiedMechanismSample => ({
    ...value,
    sliderCranks: [],
  });
  return {
    projectId: runtime.projectId,
    sourceRevision: runtime.sourceRevision,
    mechanismId: runtime.mechanismId,
    get disposed() {
      return runtime.disposed;
    },
    get inputWorkingRangeRad() {
      return runtime.inputWorkingRangeRad;
    },
    sample: (time) => sample(runtime.sample(time)),
    sampleAtInputAngle: (angle, omega, time) => sample(runtime.sampleAtInputAngle(angle, omega, time)),
    reset: () => sample(runtime.reset()),
    describeMotion: () => runtime.describeMotion(),
    describePivots: () => runtime.describePivots(),
    certifyAngularLimits: (a, b) => runtime.certifyAngularLimits(a, b),
    dispose: () => runtime.dispose(),
  };
}
export async function prepareUnifiedMechanismRuntime(
  project: Project,
  mechanismId: string,
): Promise<UnifiedMechanismRuntime> {
  if (mechanismIsComposed(project, mechanismId)) {
    return adapt(await prepareComposedRuntime(project, mechanismId));
  }
  return mechanismUsesG2(project, mechanismId)
    ? adapt(await prepareG2Runtime(project, mechanismId))
    : prepareMechanismRuntime(project, mechanismId);
}
export async function prepareIsolatedUnifiedMechanismRuntime(
  project: Project,
  mechanismId: string,
): Promise<UnifiedMechanismRuntime> {
  if (mechanismIsComposed(project, mechanismId)) {
    return adapt(await prepareIsolatedComposedRuntime(project, mechanismId));
  }
  return mechanismUsesG2(project, mechanismId)
    ? adapt(await prepareIsolatedG2Runtime(project, mechanismId))
    : prepareIsolatedMechanismRuntime(project, mechanismId);
}
export function invalidateUnifiedMechanismRuntimeCache(projectId?: string) {
  invalidateMechanismRuntimeCache(projectId);
  invalidateG2RuntimeCache(projectId);
  invalidateComposedRuntimeCache(projectId);
}
