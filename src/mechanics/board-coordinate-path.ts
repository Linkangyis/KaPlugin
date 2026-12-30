import type { BoardCoordinateUnit } from './board-motion-chain';

/** A small explicit analytic language, not caller-provided evaluators/bounds.
 * Geometry compilers derive these expressions from actual board features.
 * Raw paths prove no contact force, source ownership or manufacturing pass. */
export type CoordinateExpression =
  | { op: 'constant'; value: number }
  | { op: 'parameter' }
  | { op: 'add' | 'multiply' | 'divide'; a: CoordinateExpression; b: CoordinateExpression }
  | { op: 'sin' | 'cos' | 'negate'; a: CoordinateExpression };
export const coordinateExpression = {
  constant: (value: number): CoordinateExpression => ({ op: 'constant', value }),
  parameter: (): CoordinateExpression => ({ op: 'parameter' }),
  add: (a: CoordinateExpression, b: CoordinateExpression): CoordinateExpression => ({ op: 'add', a, b }),
  multiply: (a: CoordinateExpression, b: CoordinateExpression): CoordinateExpression => ({
    op: 'multiply',
    a,
    b,
  }),
  divide: (a: CoordinateExpression, b: CoordinateExpression): CoordinateExpression => ({
    op: 'divide',
    a,
    b,
  }),
  negate: (a: CoordinateExpression): CoordinateExpression => ({ op: 'negate', a }),
  sin: (a: CoordinateExpression): CoordinateExpression => ({ op: 'sin', a }),
  cos: (a: CoordinateExpression): CoordinateExpression => ({ op: 'cos', a }),
};
type Interval = readonly [number, number];
type Jet = { value: Interval; first: Interval; second: Interval };
type ScalarJet = { value: number; first: number; second: number };
export interface BoardCoordinatePath {
  readonly kind: 'analytic-board-coordinate-path';
  readonly coordinateUnits: readonly BoardCoordinateUnit[];
  readonly physicalPassed: false;
}
export interface BoardCoordinatePathBounds {
  readonly coordinateBounds: readonly Interval[];
  readonly firstBounds: readonly Interval[];
  readonly secondBounds: readonly Interval[];
  readonly firstAbsolute: readonly number[];
  readonly secondAbsolute: readonly number[];
  readonly parameterFrom: number;
  readonly parameterTo: number;
  readonly physicalPassed: false;
}
const paths = new WeakMap<BoardCoordinatePath, readonly CoordinateExpression[]>();
const bits = new DataView(new ArrayBuffer(8));
const boundCaches = new WeakMap<BoardCoordinatePath, Map<string, BoardCoordinatePathBounds>>();
const zero: Interval = [0, 0];
const one: Interval = [1, 1];
function finite(value: number) {
  if (!Number.isFinite(value)) {
    throw new Error('Analytic coordinate path has a nonfinite value or bound.');
  }
  return value;
}
function upward(value: number) {
  finite(value);
  if (value === 0) {
    return Number.MIN_VALUE;
  }
  bits.setFloat64(0, value);
  bits.setBigUint64(0, bits.getBigUint64(0) + (value > 0 ? 1n : -1n));
  return finite(bits.getFloat64(0));
}
const downward = (value: number) => -upward(-value);
const isZero = (a: Interval) => a[0] === 0 && a[1] === 0;
const neg = (a: Interval): Interval => [-a[1], -a[0]];
function add(a: Interval, b: Interval): Interval {
  if (isZero(a)) {
    return b;
  }
  if (isZero(b)) {
    return a;
  }
  if (a[0] === a[1] && b[0] === b[1] && a[0] === -b[0]) {
    return zero;
  }
  return [downward(a[0] + b[0]), upward(a[1] + b[1])];
}
function mul(a: Interval, b: Interval): Interval {
  if (isZero(a) || isZero(b)) {
    return zero;
  }
  const values = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return [downward(Math.min(...values)), upward(Math.max(...values))];
}
function inverse(a: Interval): Interval {
  if (a[0] <= 0 && a[1] >= 0) {
    throw new Error('Analytic coordinate path denominator crosses zero; the finite feature is singular.');
  }
  return [downward(1 / a[1]), upward(1 / a[0])];
}
function trig(a: Interval, cosine = false): Interval {
  // For huge unwrapped angles keep the full trigonometric range rather than
  // trusting a floating-point period-index calculation to find all extrema.
  if (a[1] - a[0] >= 2 * Math.PI || Math.max(Math.abs(a[0]), Math.abs(a[1])) >= 2 ** 40) {
    return [-1, 1];
  }
  const f = cosine ? Math.cos : Math.sin;
  const padding = 8 * Number.EPSILON * Math.max(1, Math.abs(a[0]), Math.abs(a[1]));
  const offset = cosine ? 0 : Math.PI / 2;
  let lo = Math.min(f(a[0]), f(a[1]));
  let hi = Math.max(f(a[0]), f(a[1]));
  for (
    let k = Math.ceil((a[0] - padding - offset) / Math.PI);
    k <= (a[1] + padding - offset) / Math.PI;
    k++
  ) {
    if (k % 2 === 0) {
      hi = 1;
    } else {
      lo = -1;
    }
  }
  return [Math.max(-1, downward(lo - 4 * Number.EPSILON)), Math.min(1, upward(hi + 4 * Number.EPSILON))];
}
function product(a: Jet, b: Jet): Jet {
  return {
    value: mul(a.value, b.value),
    first: add(mul(a.first, b.value), mul(a.value, b.first)),
    second: add(add(mul(a.second, b.value), mul([2, 2], mul(a.first, b.first))), mul(a.value, b.second)),
  };
}
function invert(a: Jet): Jet {
  const v = inverse(a.value);
  const square = mul(v, v);
  return {
    value: v,
    first: neg(mul(a.first, square)),
    second: add(mul([2, 2], mul(mul(a.first, a.first), mul(square, v))), neg(mul(a.second, square))),
  };
}
function intervalJet(
  expression: CoordinateExpression,
  t: Interval,
  memo: Map<CoordinateExpression, Jet>,
): Jet {
  const old = memo.get(expression);
  if (old) {
    return old;
  }
  let result: Jet;
  if (expression.op === 'constant') {
    result = { value: [expression.value, expression.value], first: zero, second: zero };
  } else if (expression.op === 'parameter') {
    result = { value: t, first: one, second: zero };
  } else {
    const a = intervalJet(expression.a, t, memo);
    if (expression.op === 'negate') {
      result = { value: neg(a.value), first: neg(a.first), second: neg(a.second) };
    } else if (expression.op === 'sin' || expression.op === 'cos') {
      const s = trig(a.value);
      const c = trig(a.value, true);
      const value = expression.op === 'sin' ? s : c;
      const derivative = expression.op === 'sin' ? c : neg(s);
      result = {
        value,
        first: mul(derivative, a.first),
        second: add(neg(mul(value, mul(a.first, a.first))), mul(derivative, a.second)),
      };
    } else {
      if (!('b' in expression)) {
        throw new Error('Invalid binary coordinate expression.');
      }
      const b = intervalJet(expression.b, t, memo);
      result =
        expression.op === 'add'
          ? { value: add(a.value, b.value), first: add(a.first, b.first), second: add(a.second, b.second) }
          : product(a, expression.op === 'divide' ? invert(b) : b);
    }
  }
  memo.set(expression, result);
  return result;
}
function scalarJet(
  expression: CoordinateExpression,
  t: number,
  memo: Map<CoordinateExpression, ScalarJet>,
): ScalarJet {
  const old = memo.get(expression);
  if (old) {
    return old;
  }
  let result: ScalarJet;
  if (expression.op === 'constant') {
    result = { value: expression.value, first: 0, second: 0 };
  } else if (expression.op === 'parameter') {
    result = { value: t, first: 1, second: 0 };
  } else {
    const a = scalarJet(expression.a, t, memo);
    if (expression.op === 'negate') {
      result = { value: -a.value, first: -a.first, second: -a.second };
    } else if (expression.op === 'sin' || expression.op === 'cos') {
      const value = expression.op === 'sin' ? Math.sin(a.value) : Math.cos(a.value);
      const derivative = expression.op === 'sin' ? Math.cos(a.value) : -Math.sin(a.value);
      result = {
        value,
        first: derivative * a.first,
        second: -value * a.first * a.first + derivative * a.second,
      };
    } else {
      if (!('b' in expression)) {
        throw new Error('Invalid binary coordinate expression.');
      }
      let b = scalarJet(expression.b, t, memo);
      if (expression.op === 'add') {
        result = { value: a.value + b.value, first: a.first + b.first, second: a.second + b.second };
      } else {
        if (expression.op === 'divide') {
          if (b.value === 0) {
            throw new Error('Analytic path denominator is zero.');
          }
          const v = 1 / b.value;
          b = {
            value: v,
            first: -b.first * v * v,
            second: 2 * b.first * b.first * v * v * v - b.second * v * v,
          };
        }
        result = {
          value: a.value * b.value,
          first: a.first * b.value + a.value * b.first,
          second: a.second * b.value + 2 * a.first * b.first + a.value * b.second,
        };
      }
    }
  }
  Object.values(result).forEach(finite);
  memo.set(expression, result);
  return result;
}
function captured(
  expression: CoordinateExpression,
  memo: Map<CoordinateExpression, CoordinateExpression>,
  visiting: Set<CoordinateExpression>,
): CoordinateExpression {
  if (!expression || typeof expression !== 'object') {
    throw new Error('An explicit analytic coordinate expression is required.');
  }
  const old = memo.get(expression);
  if (old) {
    return old;
  }
  if (visiting.has(expression)) {
    throw new Error('Cyclic coordinate expression.');
  }
  visiting.add(expression);
  let value: CoordinateExpression;
  switch (expression.op) {
    case 'constant':
      value = { op: 'constant', value: finite(expression.value) };
      break;
    case 'parameter':
      value = { op: 'parameter' };
      break;
    case 'negate':
    case 'sin':
    case 'cos':
      value = { op: expression.op, a: captured(expression.a, memo, visiting) };
      break;
    case 'add':
    case 'multiply':
    case 'divide':
      value = {
        op: expression.op,
        a: captured(expression.a, memo, visiting),
        b: captured(expression.b, memo, visiting),
      };
      break;
    default:
      throw new Error('Unsupported analytic coordinate expression.');
  }
  visiting.delete(expression);
  Object.freeze(value);
  memo.set(expression, value);
  return value;
}
function lookup(path: BoardCoordinatePath) {
  const expressions = paths.get(path);
  if (!expressions) {
    throw new Error(
      'A live compiled analytic path is required; copied paths and supplied bounds are not accepted.',
    );
  }
  return expressions;
}
function domain(a: number, b = a) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b > 1 || b < a) {
    throw new Error('Analytic path parameters must stay within the ordered [0, 1] interval.');
  }
}
export function compileBoardCoordinatePath(
  units: readonly BoardCoordinateUnit[],
  expressions: readonly CoordinateExpression[],
): BoardCoordinatePath {
  if (
    !Array.isArray(units) ||
    !units.length ||
    Array.from(units).some((unit) => unit !== 'rad' && unit !== 'mm') ||
    !Array.isArray(expressions) ||
    expressions.length !== units.length
  ) {
    throw new Error('An analytic path needs one explicit expression per declared coordinate.');
  }
  const memo = new Map<CoordinateExpression, CoordinateExpression>();
  const copied = Array.from(expressions, (expression) => captured(expression, memo, new Set()));
  const path = Object.freeze({
    kind: 'analytic-board-coordinate-path' as const,
    coordinateUnits: Object.freeze([...units]),
    physicalPassed: false as const,
  });
  paths.set(path, Object.freeze(copied));
  try {
    boundBoardCoordinatePath(path, 0, 1);
  } catch (error) {
    paths.delete(path);
    throw error;
  }
  return path;
}
export function sampleBoardCoordinatePath(path: BoardCoordinatePath, t: number) {
  domain(t);
  const memo = new Map<CoordinateExpression, ScalarJet>();
  const jets = lookup(path).map((expression) => scalarJet(expression, t, memo));
  return {
    coordinates: jets.map((j) => j.value),
    first: jets.map((j) => j.first),
    second: jets.map((j) => j.second),
    physicalPassed: false as const,
  };
}
export function boundBoardCoordinatePath(
  path: BoardCoordinatePath,
  from: number,
  to: number,
): BoardCoordinatePathBounds {
  domain(from, to);
  const expressions = lookup(path);
  const key = from + ':' + to;
  let cache = boundCaches.get(path);
  if (!cache) {
    cache = new Map();
    boundCaches.set(path, cache);
  }
  const old = cache.get(key);
  if (old) {
    return old;
  }
  const memo = new Map<CoordinateExpression, Jet>();
  const jets = expressions.map((expression) => intervalJet(expression, [from, to], memo));
  const abs = (v: Interval) => Math.max(Math.abs(v[0]), Math.abs(v[1]));
  const result = Object.freeze({
    coordinateBounds: Object.freeze(jets.map((j) => Object.freeze([...j.value] as [number, number]))),
    firstBounds: Object.freeze(jets.map((j) => Object.freeze([...j.first] as [number, number]))),
    secondBounds: Object.freeze(jets.map((j) => Object.freeze([...j.second] as [number, number]))),
    firstAbsolute: Object.freeze(jets.map((j) => abs(j.first))),
    secondAbsolute: Object.freeze(jets.map((j) => abs(j.second))),
    parameterFrom: from,
    parameterTo: to,
    physicalPassed: false as const,
  });
  if (cache.size >= 64) {
    cache.delete(cache.keys().next().value!);
  }
  cache.set(key, result);
  return result;
}
