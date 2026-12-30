/// <reference lib="webworker" />
import { inspectUnifiedMechanism } from './unified-inspection';
const context = self as unknown as DedicatedWorkerGlobalScope;
context.onmessage = async (event) => {
  try {
    const { project, mechanismId, stage } = event.data;
    const report = await inspectUnifiedMechanism(project, mechanismId, stage, {
      onProgress: (ratio, message) => context.postMessage({ type: 'progress', ratio, message }),
    });
    context.postMessage({ type: 'result', report });
  } catch (e: any) {
    context.postMessage({ type: 'error', code: e.code, message: e.message || String(e) });
  }
};
