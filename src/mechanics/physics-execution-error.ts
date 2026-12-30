import { logDiagnostic, sanitizeDiagnosticText } from '../diagnostics/client-log';

export interface MechanismPhysicsExecutionError {
  code: 'MECHANISM_PHYSICS_RUNTIME_ERROR';
  name: string;
  message: string;
  stack?: string;
  phase: string;
  direction?: 'forward' | 'reverse';
  simulatedSeconds: number;
  steps: number;
}
/** Retain bounded exception metadata across the Worker boundary, never geometry. */
export function mechanismPhysicsExecutionError(
  error: unknown,
  progress: Pick<MechanismPhysicsExecutionError, 'phase' | 'direction' | 'simulatedSeconds' | 'steps'>,
): MechanismPhysicsExecutionError {
  return {
    code: 'MECHANISM_PHYSICS_RUNTIME_ERROR',
    name: error instanceof Error ? error.name : 'Error',
    message: sanitizeDiagnosticText(error instanceof Error ? error.message : String(error)),
    ...(error instanceof Error && error.stack ? { stack: sanitizeDiagnosticText(error.stack, 2000) } : {}),
    ...progress,
  };
}
export function recordMechanismPhysicsExecutionError(report: {
  projectId: string;
  revision: number;
  executionError?: MechanismPhysicsExecutionError;
}) {
  const error = report.executionError;
  if (!error) {
    return;
  }
  logDiagnostic({
    level: 'error',
    category: 'mechanism-physics',
    event: 'execution-failed',
    message: error.message,
    context: {
      projectId: report.projectId,
      revision: report.revision,
      errorCode: error.code,
      stack: error.stack,
      phase: error.phase,
      reasonCode: error.name,
      simulatedSeconds: error.simulatedSeconds,
      steps: error.steps,
      direction: error.direction,
    },
  });
}
