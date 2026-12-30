import { solveFloatingMass } from './floating-base-physics';

type Triple = [number, number, number];
export interface FloatingFrictionOptions {
  maximumIterations?: number;
  velocityToleranceMmPerSec?: number;
}
export interface LocalCoulombContact {
  status: 'passed' | 'incomplete';
  mode: 'open' | 'frictionless' | 'sticking' | 'sliding' | 'unresolved';
  impulseKgMmPerSec: Triple;
  normalVelocityMmPerSec: number;
  tangentVelocityMmPerSec: [number, number];
  kineticEnergyChangeKgMm2PerSec2: number;
  energyRoundoffBoundKgMm2PerSec2: number;
  frictionCoefficient: number;
  coefficientSource: 'declared-unmeasured';
  iterations: number;
  reason?: string;
  scope: string;
}
export interface FloatingCoulombContact extends LocalCoulombContact {
  velocity: number[];
  contactInverseMass: number[][];
  predictedContactVelocityMmPerSec: Triple;
  actualContactVelocityMmPerSec: Triple;
  observedKineticDifferenceKgMm2PerSec2: number;
  observedEnergyRoundoffBoundKgMm2PerSec2: number;
}
const scope =
  'One instantaneous unilateral normal and two orthonormal physical tangent directions, through the complete coupled mass. True non-associated Coulomb disk; no normal dilation, restitution, position correction, contact trajectory, wood calibration or whole-machine pass. An incomplete candidate must not be committed or consume physical time.';
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, index) => sum + value * b[index], 0);
const multiply = (a: readonly number[][], b: readonly number[]) => a.map((row) => dot(row, b));
const finiteVector = (a: readonly number[], length: number, label: string) => {
  if (!Array.isArray(a) || a.length !== length || !a.every(Number.isFinite)) {
    throw new Error(`${label} needs ${length} finite values.`);
  }
};
function settings(mu: number, options: FloatingFrictionOptions) {
  const maximumIterations = options.maximumIterations ?? 200;
  const tolerance = options.velocityToleranceMmPerSec ?? 1e-9;
  if (
    !Number.isFinite(mu) ||
    mu < 0 ||
    !Number.isSafeInteger(maximumIterations) ||
    maximumIterations < 1 ||
    !Number.isFinite(tolerance) ||
    tolerance <= 0
  ) {
    throw new Error(
      'Declared friction must be finite and nonnegative; solver limits must be explicit positive finite values.',
    );
  }
  return { maximumIterations, tolerance };
}
function energy(velocity: Triple, w: readonly number[][], impulse: Triple) {
  const linear = impulse.map((value, index) => value * velocity[index]);
  const quadratic = impulse.flatMap((value, i) => impulse.map((other, j) => 0.5 * value * w[i][j] * other));
  const change =
    linear.reduce((sum, value) => sum + value, 0) + quadratic.reduce((sum, value) => sum + value, 0);
  const roundoff =
    128 * Number.EPSILON * [...linear, ...quadratic].reduce((sum, value) => sum + Math.abs(value), 0);
  return { change, roundoff };
}
function matrixCheck(w: readonly number[][]): string | null {
  if (
    !Array.isArray(w) ||
    w.length !== 3 ||
    w.some((row) => !Array.isArray(row) || row.length !== 3 || !row.every(Number.isFinite))
  ) {
    return 'Local contact inverse mass must be a finite 3x3 matrix.';
  }
  const scale = Math.max(...w.flat().map(Math.abs), Number.MIN_VALUE);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(w[i][j] - w[j][i]) > scale * Number.EPSILON * 128) {
        return 'Local contact inverse mass is asymmetric.';
      }
    }
  }
  if (!(w[0][0] > 0)) {
    return 'The normal direction has no actual movable degree of freedom.';
  }
  const normalized = w.map((row: readonly number[]) => row.map((value: number) => value / scale));
  const a = normalized[0][0];
  if (!(a > 0)) {
    return 'Local contact inverse-mass scale is outside the finite conditioning range.';
  }
  const s00 = normalized[1][1] - normalized[0][1] ** 2 / a;
  const s11 = normalized[2][2] - normalized[0][2] ** 2 / a;
  const s01 = normalized[1][2] - (normalized[0][1] * normalized[0][2]) / a;
  if (![s00, s11, s01].every(Number.isFinite)) {
    return 'Local contact Schur complement left the finite numeric range.';
  }
  if (
    s00 < -Number.EPSILON * 128 ||
    s11 < -Number.EPSILON * 128 ||
    s00 * s11 - s01 ** 2 < -Number.EPSILON * 256
  ) {
    return 'Local contact inverse mass is not positive semidefinite.';
  }
  return null;
}

/** Real roots of the half-angle polynomial are isolated by derivative extrema.
 * This is not a sparse angle scan: repeated roots at extrema are retained.
 * The reversed polynomial evaluates huge half-angle coordinates without x^4
 * overflow. Exhausted root brackets stay incomplete. */
function realPolynomialRoots(
  coefficients: number[],
  budget: number,
): { roots: number[]; complete: boolean; iterations: number } {
  let iterations = 0;
  let complete = true;
  const solve = (input: number[]): number[] => {
    const coefficients = input.slice();
    while (coefficients.length > 1 && coefficients.at(-1) === 0) {
      coefficients.pop();
    }
    const maximum = Math.max(...coefficients.map(Math.abs));
    if (!maximum || !Number.isFinite(maximum)) {
      complete = false;
      return [];
    }
    const c = coefficients.map((value) => value / maximum);
    const degree = c.length - 1;
    if (!degree) {
      return [];
    }
    if (degree === 1) {
      const root = -c[0] / c[1];
      if (!Number.isFinite(root)) {
        complete = false;
      }
      return Number.isFinite(root) ? [root] : [];
    }
    const bound = 1 + Math.max(...c.slice(0, -1).map((value) => Math.abs(value / c.at(-1)!)));
    if (!Number.isFinite(bound)) {
      complete = false;
      return [];
    }
    const critical = solve(c.slice(1).map((value, index) => value * (index + 1)))
      .filter((value) => value > -bound && value < bound)
      .sort((a, b) => a - b);
    const evaluate = (x: number) => {
      let value = 0;
      let magnitude = 0;
      if (Math.abs(x) <= 1) {
        for (let i = degree; i >= 0; i--) {
          value = value * x + c[i];
          magnitude = magnitude * Math.abs(x) + Math.abs(c[i]);
        }
      } else {
        const inverse = 1 / x;
        for (let i = 0; i <= degree; i++) {
          value = value * inverse + c[i];
          magnitude = magnitude * Math.abs(inverse) + Math.abs(c[i]);
        }
        if (x < 0 && degree % 2) {
          value *= -1;
        }
      }
      return { value, zero: Math.abs(value) <= magnitude * Number.EPSILON * 128 };
    };
    const points = [-bound, ...critical, bound];
    const roots = critical.filter((x) => evaluate(x).zero);
    const correction = (x: number) => {
      let p = 0;
      let derivative = 0;
      if (Math.abs(x) <= 1) {
        for (let i = degree; i >= 0; i--) {
          p = p * x + c[i];
        }
        for (let i = degree; i >= 1; i--) {
          derivative = derivative * x + i * c[i];
        }
        return p / derivative;
      }
      const inverse = 1 / x;
      for (let i = 0; i <= degree; i++) {
        p = p * inverse + c[i];
      }
      for (let i = 1; i <= degree; i++) {
        derivative = derivative * inverse + i * c[i];
      }
      return (p / derivative) * x;
    };
    for (let i = 0; i + 1 < points.length; i++) {
      let left = points[i];
      let right = points[i + 1];
      let a = evaluate(left);
      const b = evaluate(right);
      if (a.zero) {
        roots.push(left);
      }
      if (b.zero) {
        roots.push(right);
      }
      if (a.value < 0 === b.value < 0 || a.zero || b.zero) {
        continue;
      }
      let resolved = false;
      let candidate = left / 2 + right / 2;
      for (let step = 0; step < budget; step++) {
        if (iterations >= budget) {
          complete = false;
          break;
        }
        const middle = candidate;
        const m = evaluate(middle);
        iterations++;
        if (
          m.zero ||
          middle === left ||
          middle === right ||
          Math.abs(2 * Math.atan(right) - 2 * Math.atan(left)) <= 8 * Number.EPSILON
        ) {
          roots.push(middle);
          resolved = true;
          break;
        }
        if (a.value < 0 === m.value < 0) {
          left = middle;
          a = m;
        } else {
          right = middle;
        }
        const newton = middle - correction(middle);
        candidate =
          Number.isFinite(newton) && newton > left && newton < right && newton !== middle
            ? newton
            : left / 2 + right / 2;
      }
      if (!resolved) {
        complete = false;
      }
    }
    return roots.filter(
      (root, index) =>
        !roots.slice(0, index).some((other) => Math.abs(2 * Math.atan(root) - 2 * Math.atan(other)) < 1e-12),
    );
  };
  const roots = solve(coefficients);
  return { roots, complete, iterations };
}

/** W=J M^-1 J^T, vc=Jv in [normal,tangent1,tangent2] order.
 * Slip solves vnPost=0 and lambdaT=-mu*lambdaN*vtPost/|vtPost|.
 * It deliberately does NOT project onto an associated friction-cone QP,
 * whose normal velocity would generally dilate by mu*|vtPost|. */
export function solveLocalCoulomb(
  w: readonly number[][],
  contactVelocity: Triple,
  mu: number,
  options: FloatingFrictionOptions = {},
): LocalCoulombContact {
  finiteVector(contactVelocity, 3, 'Physical contact velocity');
  const { maximumIterations, tolerance } = settings(mu, options);
  const result: LocalCoulombContact = {
    status: 'incomplete',
    mode: 'unresolved',
    impulseKgMmPerSec: [0, 0, 0],
    normalVelocityMmPerSec: contactVelocity[0],
    tangentVelocityMmPerSec: [contactVelocity[1], contactVelocity[2]],
    kineticEnergyChangeKgMm2PerSec2: 0,
    energyRoundoffBoundKgMm2PerSec2: 0,
    frictionCoefficient: mu,
    coefficientSource: 'declared-unmeasured',
    iterations: 0,
    scope,
  };
  const fail = (reason: string) => {
    result.reason = reason;
    return result;
  };
  const problem = matrixCheck(w);
  if (problem) {
    return fail(problem);
  }
  const accept = (impulse: Triple, mode: LocalCoulombContact['mode']): LocalCoulombContact => {
    const change = multiply(w, impulse);
    const post = contactVelocity.map((value, index) => value + change[index]) as Triple;
    const audit = energy(contactVelocity, w, impulse);
    result.impulseKgMmPerSec = impulse;
    result.normalVelocityMmPerSec = post[0];
    result.tangentVelocityMmPerSec = [post[1], post[2]];
    result.kineticEnergyChangeKgMm2PerSec2 = audit.change;
    result.energyRoundoffBoundKgMm2PerSec2 = audit.roundoff;
    if (![...impulse, ...post, audit.change, audit.roundoff].every(Number.isFinite)) {
      return fail('Contact impulse/velocity/energy left the finite numeric range.');
    }
    if (impulse[0] < 0 || post[0] < -tolerance || (impulse[0] > 0 && Math.abs(post[0]) > tolerance)) {
      return fail('Actual unilateral normal complementarity was not resolved.');
    }
    if (
      mode !== 'frictionless' &&
      Math.hypot(impulse[1], impulse[2]) >
        mu * impulse[0] +
          128 * Number.EPSILON * Math.max(impulse[0], Math.hypot(...impulse), Number.MIN_VALUE)
    ) {
      return fail('Candidate exceeds the true Coulomb friction disk.');
    }
    if (mode === 'sticking' && Math.hypot(post[1], post[2]) > tolerance) {
      return fail('Static friction did not actually stop the two tangent velocities.');
    }
    if (mode === 'sliding') {
      const speed = Math.hypot(post[1], post[2]);
      if (speed <= tolerance) {
        return fail('Sliding direction is unresolved at a zero-speed transition.');
      }
      const residual = Math.hypot(
        impulse[1] + (mu * impulse[0] * post[1]) / speed,
        impulse[2] + (mu * impulse[0] * post[2]) / speed,
      );
      if (residual > Math.max(1, Math.abs(mu * impulse[0])) * Number.EPSILON * 1024) {
        return fail('Friction does not oppose the ACTUAL post-impulse tangent velocity.');
      }
    }
    if (audit.change > audit.roundoff) {
      return fail('Passive Coulomb contact produced a positive stable kinetic-energy change.');
    }
    result.status = 'passed';
    result.mode = mode;
    return result;
  };
  if (contactVelocity[0] >= 0) {
    return accept([0, 0, 0], 'open');
  }
  if (mu === 0) {
    return accept([-contactVelocity[0] / w[0][0], 0, 0], 'frictionless');
  } // Rank-deficient tooth tangents are immaterial to mu=0.
  let sticking: number[];
  try {
    sticking = solveFloatingMass(
      w,
      contactVelocity.map((value) => -value),
    );
  } catch {
    return fail(
      'Local Coulomb tangent directions are singular or ill-conditioned; no regularizer or fictitious degree of freedom was added.',
    );
  }
  if (sticking[0] >= 0 && Math.hypot(sticking[1], sticking[2]) <= mu * sticking[0]) {
    return accept(sticking as Triple, 'sticking');
  }
  const [vn, vx, vy] = contactVelocity;
  const a = w[0][0];
  const bx = w[0][1];
  const by = w[0][2];
  const c00 = w[1][1];
  const c01 = w[1][2];
  const c11 = w[2][2];
  if (a - mu * Math.hypot(bx, by) <= 128 * Number.EPSILON * Math.max(a, mu * Math.hypot(bx, by))) {
    return fail(
      'Potential Painleve normal/tangent coupling: a uniformly positive sliding denominator and unique physical branch are not certified.',
    );
  }
  const A = a * vy - vn * by;
  const B = -a * vx + vn * bx;
  const F = (-mu * (bx * vy - by * vx)) / 2;
  const D = (-mu * (bx * vy + by * vx)) / 2 + vn * mu * c01;
  const E = (mu * (bx * vx - by * vy + vn * (c11 - c00))) / 2;
  // Choose a well-conditioned half-angle chart. These eight evaluations choose
  // a coordinate basis only; physical roots are still ALL isolated by the full
  // quartic below. A degree-two trigonometric polynomial cannot vanish at all
  // eight chart poles unless identically zero. No sparse slip-direction scan.
  const poles = Array.from({ length: 8 }, (_, index) => (index * Math.PI) / 4);
  const equation = (angle: number) =>
    A * Math.cos(angle) + B * Math.sin(angle) + F + D * Math.cos(2 * angle) + E * Math.sin(2 * angle);
  const pole = poles.reduce(
    (best, angle) => (Math.abs(equation(angle)) > Math.abs(equation(best)) ? angle : best),
    poles[0],
  );
  const offset = pole - Math.PI;
  const co = Math.cos(offset);
  const si = Math.sin(offset);
  const basis = [
    [1, 0, 0],
    [0, co, si],
    [0, -si, co],
  ];
  const chartW = basis.map((row) =>
    basis.map((other) => row.reduce((sum, value, i) => sum + value * dot(w[i], other), 0)),
  );
  const chartVelocity = basis.map((row) => dot(row, contactVelocity));
  const x = chartVelocity[1];
  const y = chartVelocity[2];
  const b0 = chartW[0][1];
  const b1 = chartW[0][2];
  const t00 = chartW[1][1];
  const t01 = chartW[1][2];
  const t11 = chartW[2][2];
  const ca = a * y - vn * b1;
  const cb = -a * x + vn * b0;
  const cf = (-mu * (b0 * y - b1 * x)) / 2;
  const cd = (-mu * (b0 * y + b1 * x)) / 2 + vn * mu * t01;
  const ce = (mu * (b0 * x - b1 * y + vn * (t11 - t00))) / 2;
  const polynomial = [ca + cf + cd, 2 * cb + 4 * ce, 2 * cf - 6 * cd, 2 * cb - 4 * ce, -ca + cf + cd];
  const isolated = realPolynomialRoots(polynomial, maximumIterations);
  result.iterations = isolated.iterations;
  if (!isolated.complete) {
    return fail(
      'The explicit Coulomb sliding-root budget or numeric range was exhausted; no higher-precision retry was made.',
    );
  }
  const angles = [...isolated.roots.map((root) => 2 * Math.atan(root) + offset)];
  if (Math.abs(-ca + cf + cd) <= Number.EPSILON * 128 * Math.max(...polynomial.map(Math.abs))) {
    angles.push(Math.PI + offset);
  }
  const candidates: Triple[] = [];
  for (const isolatedAngle of angles) {
    let angle = isolatedAngle;
    // Returning from a rotated half-angle chart can lose one angular ulp. Near
    // sticking, cancellation in the actual post-velocity magnifies that error.
    // Polish the ORIGINAL cross equation within the SAME iteration budget and
    // double precision, then keep the unchanged actual-law/energy acceptance.
    // All polynomial roots have already been isolated; no angular scan, new
    // branch, normal dilation or tolerance relaxation is introduced here.
    while (result.iterations < maximumIterations) {
      const h: [number, number] = [Math.cos(angle), Math.sin(angle)];
      const hp: [number, number] = [-h[1], h[0]];
      const denominator = a - mu * (bx * h[0] + by * h[1]);
      const normal = -vn / denominator;
      const impulse: Triple = [normal, -mu * normal * h[0], -mu * normal * h[1]];
      const post = contactVelocity.map((value, index) => value + dot(w[index], impulse)) as Triple;
      const speed = Math.hypot(post[1], post[2]);
      if (!(normal > 0) || speed <= tolerance || h[0] * post[1] + h[1] * post[2] <= 0) {
        break;
      }
      const lawResidual = Math.hypot(
        impulse[1] + (mu * normal * post[1]) / speed,
        impulse[2] + (mu * normal * post[2]) / speed,
      );
      if (lawResidual <= Math.max(1, Math.abs(mu * normal)) * Number.EPSILON * 1024) {
        break;
      }
      const normalDerivative = (normal * mu * (bx * hp[0] + by * hp[1])) / denominator;
      const impulseDerivative: Triple = [
        normalDerivative,
        -mu * (normalDerivative * h[0] + normal * hp[0]),
        -mu * (normalDerivative * h[1] + normal * hp[1]),
      ];
      const postDerivative = multiply(w, impulseDerivative);
      const cross = h[0] * post[2] - h[1] * post[1];
      const derivative =
        hp[0] * post[2] + h[0] * postDerivative[2] - hp[1] * post[1] - h[1] * postDerivative[1];
      const correction = cross / derivative;
      const next = angle - correction;
      // A chart error is local. A large Newton displacement cannot inherit the
      // isolated root's identity and remains unresolved at final acceptance.
      if (!Number.isFinite(next) || Math.abs(correction) > 1e-7 || next === angle) {
        break;
      }
      angle = next;
      result.iterations++;
    }
    const h: [number, number] = [Math.cos(angle), Math.sin(angle)];
    const normal = -vn / (a - mu * (bx * h[0] + by * h[1]));
    const impulse: Triple = [normal, -mu * normal * h[0], -mu * normal * h[1]];
    const post = contactVelocity.map((value, index) => value + dot(w[index], impulse)) as Triple;
    const speed = Math.hypot(post[1], post[2]);
    const residual = Math.hypot(post[1] - speed * h[0], post[2] - speed * h[1]);
    if (
      normal > 0 &&
      speed > tolerance &&
      residual <= Math.max(tolerance, 1024 * Number.EPSILON * Math.max(speed, Math.abs(vx), Math.abs(vy)))
    ) {
      if (
        !candidates.some(
          (prior) =>
            Math.hypot(...prior.map((value, index) => value - impulse[index])) <= Math.max(1, normal) * 1e-11,
        )
      ) {
        candidates.push(impulse);
      }
    }
  }
  if (candidates.length !== 1) {
    return fail(
      candidates.length
        ? 'Multiple true Coulomb sliding branches remain unresolved.'
        : 'No unique true Coulomb sliding branch satisfied the physical post-velocity direction.',
    );
  }
  return accept(candidates[0], 'sliding');
}

/** Full-mass wrapper. Normal and tangent rows share ONE original velocity and
 * the full moving-base M; returned-v residuals are checked independently of W.
 * The caller must also solve/check all simultaneous contacts and trajectories. */
export function solveFloatingCoulombContact(
  matrix: readonly number[][],
  velocity: readonly number[],
  normalJacobian: readonly number[],
  tangentJacobianPair: readonly [readonly number[], readonly number[]],
  mu: number,
  options: FloatingFrictionOptions = {},
): FloatingCoulombContact {
  const n = matrix.length;
  finiteVector(velocity, n, 'Floating contact velocity');
  finiteVector(normalJacobian, n, 'Actual normal Jacobian');
  if (!Array.isArray(tangentJacobianPair) || tangentJacobianPair.length !== 2) {
    throw new Error('A true 3D Coulomb disk needs two declared physical tangent rows.');
  }
  tangentJacobianPair.forEach((row) => finiteVector(row, n, 'Actual tangent Jacobian'));
  const { tolerance } = settings(mu, options);
  const rows = [normalJacobian, ...tangentJacobianPair];
  const columns = rows.map((row) => solveFloatingMass(matrix, row));
  const w = rows.map((row) => columns.map((column) => dot(row, column)));
  const vc = rows.map((row) => dot(row, velocity)) as Triple;
  const local = solveLocalCoulomb(w, vc, mu, options);
  const next = velocity.map(
    (value, index) =>
      value +
      columns.reduce((sum, column, contact) => sum + column[index] * local.impulseKgMmPerSec[contact], 0),
  );
  const actual = rows.map((row) => dot(row, next)) as Triple;
  const predicted = [local.normalVelocityMmPerSec, ...local.tangentVelocityMmPerSec] as Triple;
  const beforeTerms = velocity.map((value, index) => 0.5 * value * dot(matrix[index], velocity));
  const afterTerms = next.map((value, index) => 0.5 * value * dot(matrix[index], next));
  const observed =
    afterTerms.reduce((sum, value) => sum + value, 0) - beforeTerms.reduce((sum, value) => sum + value, 0);
  const observedBound =
    Number.EPSILON * 128 * [...beforeTerms, ...afterTerms].reduce((sum, value) => sum + Math.abs(value), 0);
  const result: FloatingCoulombContact = {
    ...local,
    velocity: next,
    contactInverseMass: w,
    predictedContactVelocityMmPerSec: predicted,
    actualContactVelocityMmPerSec: actual,
    normalVelocityMmPerSec: actual[0],
    tangentVelocityMmPerSec: [actual[1], actual[2]],
    observedKineticDifferenceKgMm2PerSec2: observed,
    observedEnergyRoundoffBoundKgMm2PerSec2: observedBound,
  };
  if (![...next, ...actual, observed, observedBound].every(Number.isFinite)) {
    result.status = 'incomplete';
    result.reason = 'Actual floating impulse update left finite velocity/energy range.';
  } else if (result.status === 'passed') {
    const normal = local.impulseKgMmPerSec[0];
    const speed = Math.hypot(actual[1], actual[2]);
    if (
      Math.hypot(...actual.map((value, index) => value - predicted[index])) > tolerance ||
      actual[0] < -tolerance ||
      (normal > 0 && Math.abs(actual[0]) > tolerance)
    ) {
      result.status = 'incomplete';
      result.reason =
        'The returned floating velocity did not satisfy the predicted normal/tangent update; numeric cancellation is unresolved.';
    } else if (local.mode === 'sticking' && speed > tolerance) {
      result.status = 'incomplete';
      result.reason = 'Returned floating tangent velocity was not actually sticking.';
    } else if (
      local.mode === 'sliding' &&
      (speed <= tolerance ||
        Math.hypot(
          local.impulseKgMmPerSec[1] + (mu * normal * actual[1]) / speed,
          local.impulseKgMmPerSec[2] + (mu * normal * actual[2]) / speed,
        ) >
          Math.max(1, mu * normal) * Number.EPSILON * 2048)
    ) {
      result.status = 'incomplete';
      result.reason = 'Returned floating friction was not opposite actual sliding velocity.';
    } else if (
      Math.abs(observed - local.kineticEnergyChangeKgMm2PerSec2) >
      observedBound + local.energyRoundoffBoundKgMm2PerSec2
    ) {
      result.status = 'incomplete';
      result.reason =
        'Independent full-mass kinetic energy disagreed with the stable contact operator ledger.';
    }
  }
  return result;
}
