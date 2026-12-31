import type { MotionHistory } from './movement';
import { simulateGravity } from './simulate';
import { physicsError, type PhysicsInput } from './types';
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PhysicsInput>) => void) | null;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};
scope.onmessage = async (event) => {
  try {
    let history: MotionHistory | undefined;
    const result = await simulateGravity(
      event.data,
      (progress) => scope.postMessage({ type: 'progress', progress }),
      (value) => {
        history = value;
      },
    );
    scope.postMessage(
      { type: 'result', result, history },
      history?.rows.map((r) => r.peaks.buffer as ArrayBuffer),
    );
  } catch (error) {
    scope.postMessage({ type: 'result', result: physicsError(event.data, error) });
  }
};
