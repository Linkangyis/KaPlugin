import { simulateGravity } from './simulate';
import { physicsError, type PhysicsInput } from './types';
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PhysicsInput>) => void) | null;
  postMessage: (value: unknown) => void;
};
scope.onmessage = async (event) => {
  try {
    const result = await simulateGravity(event.data, (progress) =>
      scope.postMessage({ type: 'progress', progress }),
    );
    scope.postMessage({ type: 'result', result });
  } catch (error) {
    scope.postMessage({ type: 'result', result: physicsError(event.data, error) });
  }
};
