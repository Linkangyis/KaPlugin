import { queryProjection } from './plan';
self.onmessage = ({ data: { p, name, args } }) => {
  try {
    self.postMessage({ result: queryProjection(p, name, args) });
  } catch (e: any) {
    self.postMessage({
      code: e.code || 'PROJECTION_GEOMETRY',
      error: e.message || String(e),
      details: e.details,
    });
  }
};
