/**
 * Copy a data graph without serializing its immutable strings. structuredClone
 * recreates large data URL strings in V8; retaining 100 undo entries can then
 * retain hundreds of copies of every imported image.
 *
 * Mutable records/arrays are always detached, including cyclic/shared nodes.
 * Exotic objects and accessors use the native algorithm for the entire graph,
 * preserving its built-in types, aliasing and rejection behavior. The fast path
 * does not invoke accessors before deciding to fall back.
 */
export function cloneData<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? structuredClone(value) : value;
  }
  const copies = new WeakMap<object, object>();
  const pending: { source: object; target: object }[] = [];
  let nativeRequired = false;
  const copy = (source: unknown): unknown => {
    if (source === null || typeof source !== 'object') {
      if (typeof source === 'function' || typeof source === 'symbol') {
        nativeRequired = true;
      }
      return source;
    }
    const existing = copies.get(source);
    if (existing) {
      return existing;
    }
    const array = Array.isArray(source);
    const prototype = Object.getPrototypeOf(source);
    if (!array && prototype !== Object.prototype && prototype !== null) {
      nativeRequired = true;
      return undefined;
    }
    const target = array ? new Array(source.length) : {};
    copies.set(source, target);
    pending.push({ source, target });
    return target;
  };
  const result = copy(value);
  while (pending.length && !nativeRequired) {
    const { source, target } = pending.pop()!;
    for (const key of Object.keys(source)) {
      const descriptor = Object.getOwnPropertyDescriptor(source, key)!;
      if (!('value' in descriptor)) {
        nativeRequired = true;
        break;
      }
      const child = copy(descriptor.value);
      if (nativeRequired) {
        break;
      }
      // Defining an own property also handles a literal "__proto__" safely.
      Object.defineProperty(target, key, {
        value: child,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return nativeRequired ? structuredClone(value) : (result as T);
}
