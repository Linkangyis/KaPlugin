/// <reference lib="webworker" />
import { inspectMechanismLoadedDynamics } from './planar-train-physics';
import { publicMechanismPhysicsReport } from './physics-report';
import { inspectGroundMechanismDynamics } from './floating-physics-report';
const context = self as unknown as DedicatedWorkerGlobalScope;
context.onmessage = async (event) => {
  try {
    const { project, mechanismId, request } = event.data;
    const onProgress = (ratio: number, message: string) =>
      context.postMessage({ type: 'progress', ratio, message });
    const report =
      request.mode === 'free-ground'
        ? await inspectGroundMechanismDynamics(project, mechanismId, { ...request, onProgress })
        : publicMechanismPhysicsReport(
            await inspectMechanismLoadedDynamics(project, mechanismId, { ...request, onProgress }),
          );
    context.postMessage({ type: 'result', report });
  } catch (error: any) {
    context.postMessage({ type: 'error', code: error.code, message: error.message || String(error) });
  }
};
