/** Exact planar circle-intersection kinematics for four real pin-connected
 * boards. Branch is sign cross(D-B,C-B), not an ambiguous open/crossed label.
 * A and D are ground pivots, B the input pin and C the coupler/output pin.
 * No force, friction, bearing, material or manufacturing approval is implied.
 * Reference: https://www.cs.cmu.edu/~rapidproto/mechanisms/chpt5.html */
export class FourBarError extends Error {
  constructor(
    readonly code: 'invalid-parameter' | 'unreachable' | 'singular' | 'range' | 'numeric',
    message: string,
  ) {
    super(message);
    this.name = 'FourBarError';
  }
}
export interface FourBarDefinition {
  groundLengthMm: number;
  inputLengthMm: number;
  couplerLengthMm: number;
  outputLengthMm: number;
  branch: 'positive' | 'negative';
  initialInputAngleRad: number;
  inputAngleRangeRad: [number, number];
}
export interface FourBarRangeCertificate {
  status: 'passed' | 'incomplete';
  inputAngleRangeRad: [number, number];
  pivotDistanceRangeMm: [number, number];
  minimumElbowHeightMm: number;
  reason?: string;
}
export interface CompiledFourBar extends FourBarDefinition {
  kind: 'four-bar';
  model: 'ideal-kinematics';
  fullPoseRepeatInputTurns: '1' | null;
  inputWorkingRangeRad: [number, number] | null;
  certificate: FourBarRangeCertificate;
  maximumCouplerPinSpeedMmPerInputRad: number;
  maximumCouplerPinAccelerationMmPerInputRad2: number;
  maximumCouplerAngularSpeedPerInputRad: number;
  maximumOutputAngularSpeedPerInputRad: number;
  maximumCouplerAngularAccelerationPerInputRad2: number;
  maximumOutputAngularAccelerationPerInputRad2: number;
  initialCouplerAngleRad: number;
  initialOutputAngleRad: number;
  scope: string;
}
export interface FourBarSample {
  model: 'ideal-kinematics';
  inputAngleRad: number;
  inputAngleDeltaRad: number;
  inputPinMm: [number, number];
  outputPinMm: [number, number];
  inputPinDerivativeMmPerRad: [number, number];
  outputPinDerivativeMmPerRad: [number, number];
  couplerAngleRad: number;
  outputAngleRad: number;
  couplerAngleDeltaRad: number;
  outputAngleDeltaRad: number;
  couplerAngularVelocityRadPerSec: number;
  outputAngularVelocityRadPerSec: number;
  elbowHeightMm: number;
}
const TAU = 2 * Math.PI;
const fail = (code: FourBarError['code'], message: string): never => {
  throw new FourBarError(code, message);
};
function finite(values: number[], label: string) {
  if (!values.every(Number.isFinite)) {
    fail('numeric', label + ' exceeds finite numeric range.');
  }
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      immutable(child);
    }
    Object.freeze(value);
  }
  return value;
}
function distanceRange(d: number, a: number, range: [number, number]): [number, number] {
  const [lo, hi] = range;
  const cosines = [Math.cos(lo), Math.cos(hi)];
  if (hi - lo >= TAU) {
    cosines.push(-1, 1);
  } else {
    const first = Math.ceil(lo / Math.PI);
    const last = Math.floor(hi / Math.PI);
    for (let k = first; k <= last; k++) {
      cosines.push(k % 2 ? -1 : 1);
    }
  }
  // hypot of vectors avoids catastrophic cancellation at the aligned pose.
  const q = (cos: number) => Math.hypot(d - a * cos, a * Math.sqrt(Math.max(0, 1 - cos * cos)));
  const result: [number, number] = [q(Math.max(...cosines)), q(Math.min(...cosines))];
  finite(result, 'Ground/input separation');
  return result;
}
function certify(p: FourBarDefinition, absolute: [number, number]): FourBarRangeCertificate {
  finite(absolute, 'Input working range');
  if (absolute[0] > absolute[1]) {
    fail('invalid-parameter', 'Input angle range must increase.');
  }
  const q = distanceRange(p.groundLengthMm, p.inputLengthMm, absolute);
  const b = p.couplerLengthMm;
  const c = p.outputLengthMm;
  const scale = Math.max(p.groundLengthMm, p.inputLengthMm, b, c);
  const tolerance = 128 * Number.EPSILON * scale;
  const h = (q: number) => q / 2 + (b * b - c * c) / (2 * q);
  let minimumElbowHeightMm = 0;
  let reason: string | undefined;
  if (q[0] <= tolerance) {
    reason = 'Coincident B/D pivots leave the branch undetermined.';
  } else if (q[0] <= Math.abs(b - c) + tolerance || q[1] >= b + c - tolerance) {
    reason = 'The complete input domain reaches a toggle or an unreachable circle intersection.';
  } else {
    const hmax = Math.max(Math.abs(h(q[0])), Math.abs(h(q[1])));
    minimumElbowHeightMm = Math.sqrt(Math.max(0, (b - hmax) * (b + hmax)));
    if (minimumElbowHeightMm <= tolerance) {
      reason = 'The complete domain has no strictly positive branch/singularity margin.';
    }
  }
  finite([minimumElbowHeightMm], 'Elbow height');
  return {
    status: reason ? 'incomplete' : 'passed',
    inputAngleRangeRad: [...absolute],
    pivotDistanceRangeMm: q,
    minimumElbowHeightMm,
    ...(reason ? { reason } : {}),
  };
}
function raw(p: FourBarDefinition, theta: number) {
  const d = p.groundLengthMm;
  const a = p.inputLengthMm;
  const b = p.couplerLengthMm;
  const c = p.outputLengthMm;
  const sign = p.branch === 'positive' ? 1 : -1;
  const B: [number, number] = [a * Math.cos(theta), a * Math.sin(theta)];
  const Bp: [number, number] = [-B[1], B[0]];
  const dx = d - B[0];
  const dy = -B[1];
  const q = Math.hypot(dx, dy);
  if (q <= 0) {
    fail('singular', 'Coincident B/D pivots.');
  }
  const ex = dx / q;
  const ey = dy / q;
  const h = q / 2 + (b * b - c * c) / (2 * q);
  const H2 = (b - h) * (b + h);
  if (H2 <= 0) {
    fail(H2 < 0 ? 'unreachable' : 'singular', 'No strict circle-intersection branch exists.');
  }
  const H = Math.sqrt(H2);
  const qp = (-dx * Bp[0] - dy * Bp[1]) / q;
  const hp = (0.5 - (b * b - c * c) / (2 * q * q)) * qp;
  const Hp = (-h * hp) / H;
  const exp = (-Bp[0] - ex * qp) / q;
  const eyp = (-Bp[1] - ey * qp) / q;
  const C: [number, number] = [B[0] + h * ex - sign * H * ey, B[1] + h * ey + sign * H * ex];
  const Cp: [number, number] = [
    Bp[0] + hp * ex + h * exp - sign * (Hp * ey + H * eyp),
    Bp[1] + hp * ey + h * eyp + sign * (Hp * ex + H * exp),
  ];
  let phi: number;
  if (a > d) {
    const k = d / a;
    phi = theta + Math.PI + Math.atan2(k * Math.sin(theta), 1 - k * Math.cos(theta));
  } else if (a < d) {
    const k = a / d;
    phi = Math.atan2(-k * Math.sin(theta), 1 - k * Math.cos(theta));
  } else {
    const initial = p.initialInputAngleRad;
    phi = Math.atan2(-Math.sin(initial), 1 - Math.cos(initial)) + (theta - initial) / 2;
  }
  const beta = phi + Math.atan2(sign * H, h);
  const psi = phi + Math.atan2(sign * H, h - q);
  const ux = C[0] - B[0];
  const uy = C[1] - B[1];
  const betap = (ux * (Cp[1] - Bp[1]) - uy * (Cp[0] - Bp[0])) / (b * b);
  const psip = ((C[0] - d) * Cp[1] - C[1] * Cp[0]) / (c * c);
  finite([...B, ...Bp, ...C, ...Cp, beta, psi, betap, psip, H], 'Four-bar derived pose/velocity');
  return { B, Bp, C, Cp, beta, psi, betap, psip, H };
}
export function compileFourBar(input: FourBarDefinition): CompiledFourBar {
  if (!input || typeof input !== 'object') {
    fail('invalid-parameter', 'Four-bar definition must be an object.');
  }
  if (!Array.isArray(input.inputAngleRangeRad) || input.inputAngleRangeRad.length !== 2) {
    fail('invalid-parameter', 'Input angle domain needs exactly two finite endpoints.');
  }
  const p = { ...input, inputAngleRangeRad: [...input.inputAngleRangeRad] as [number, number] };
  for (const key of ['groundLengthMm', 'inputLengthMm', 'couplerLengthMm', 'outputLengthMm'] as const) {
    if (!Number.isFinite(p[key]) || p[key] <= 0) {
      fail('invalid-parameter', key + ' must be finite and positive.');
    }
  }
  if (
    (p.branch !== 'positive' && p.branch !== 'negative') ||
    !Array.isArray(input.inputAngleRangeRad) ||
    input.inputAngleRangeRad.length !== 2 ||
    ![p.initialInputAngleRad, ...p.inputAngleRangeRad].every(Number.isFinite) ||
    p.inputAngleRangeRad[0] >= p.inputAngleRangeRad[1]
  ) {
    fail('invalid-parameter', 'Branch and strictly increasing finite angle domain must be explicit.');
  }
  if (p.initialInputAngleRad < p.inputAngleRangeRad[0] || p.initialInputAngleRad > p.inputAngleRangeRad[1]) {
    fail('range', 'The actual initial input angle is outside its declared design domain.');
  }
  const certificate = certify(p, p.inputAngleRangeRad);
  if (certificate.status !== 'passed') {
    fail('unreachable', certificate.reason!);
  }
  finite([p.inputAngleRangeRad[1] - p.inputAngleRangeRad[0]], 'Domain span');
  const full = p.inputAngleRangeRad[1] - p.inputAngleRangeRad[0] >= TAU;
  const qmin = certificate.pivotDistanceRangeMm[0];
  const a = p.inputLengthMm;
  const b = p.couplerLengthMm;
  const c = p.outputLengthMm;
  const diff = Math.abs(b * b - c * c);
  const Hmin = certificate.minimumElbowHeightMm;
  const ep = (2 * a) / qmin;
  const qpp = a + (2 * a * a) / qmin;
  const hp = (0.5 + diff / (2 * qmin * qmin)) * a;
  const hpp = (0.5 + diff / (2 * qmin * qmin)) * qpp + (diff * a * a) / qmin ** 3;
  const Hp = (b * hp) / Hmin;
  const Hpp = (hp * hp + b * hpp) / Hmin + (b * b * hp * hp) / Hmin ** 3;
  const epp = (a + 2 * ep * a + qpp) / qmin;
  const speed = a + hp + 2 * b * ep + Hp;
  const acceleration = a + hpp + 2 * hp * ep + 2 * b * epp + Hpp + 2 * Hp * ep;
  const initial = raw(p, p.initialInputAngleRad);
  finite([speed, acceleration], 'Four-bar complete-domain speed bounds');
  return immutable({
    ...p,
    kind: 'four-bar',
    model: 'ideal-kinematics',
    fullPoseRepeatInputTurns: full ? '1' : null,
    inputWorkingRangeRad: full
      ? null
      : [p.inputAngleRangeRad[0] - p.initialInputAngleRad, p.inputAngleRangeRad[1] - p.initialInputAngleRad],
    certificate,
    maximumCouplerPinSpeedMmPerInputRad: speed,
    maximumCouplerPinAccelerationMmPerInputRad2: acceleration,
    maximumCouplerAngularSpeedPerInputRad: (speed + a) / b,
    maximumOutputAngularSpeedPerInputRad: speed / c,
    maximumCouplerAngularAccelerationPerInputRad2: (acceleration + a) / b,
    maximumOutputAngularAccelerationPerInputRad2: acceleration / c,
    initialCouplerAngleRad: initial.beta,
    initialOutputAngleRad: initial.psi,
    scope:
      'Exact planar four-pin positions with a strict whole-domain circle-intersection margin and conservative velocity bounds. Input hard limits belong to actual joints. No material, load, friction or production approval.',
  });
}
export function certifyFourBarInputRange(
  compiled: CompiledFourBar,
  fromDeltaRad: number,
  toDeltaRad: number,
): FourBarRangeCertificate {
  finite([fromDeltaRad, toDeltaRad], 'Input delta domain');
  const absolute: [number, number] = [
    compiled.initialInputAngleRad + Math.min(fromDeltaRad, toDeltaRad),
    compiled.initialInputAngleRad + Math.max(fromDeltaRad, toDeltaRad),
  ];
  finite(absolute, 'Absolute input domain');
  if (
    compiled.inputWorkingRangeRad &&
    (Math.min(fromDeltaRad, toDeltaRad) < compiled.inputWorkingRangeRad[0] ||
      Math.max(fromDeltaRad, toDeltaRad) > compiled.inputWorkingRangeRad[1])
  ) {
    return {
      ...certify(compiled, absolute),
      status: 'incomplete',
      reason: 'Requested range exceeds the declared finite design domain.',
    };
  }
  return certify(compiled, absolute);
}
export function sampleFourBar(
  compiled: CompiledFourBar,
  inputAngleDeltaRad: number,
  inputAngularVelocityRadPerSec = 0,
): FourBarSample {
  finite([inputAngleDeltaRad, inputAngularVelocityRadPerSec], 'Input angle/velocity');
  if (
    compiled.inputWorkingRangeRad &&
    (inputAngleDeltaRad < compiled.inputWorkingRangeRad[0] ||
      inputAngleDeltaRad > compiled.inputWorkingRangeRad[1])
  ) {
    fail('range', 'Input exceeds the true finite four-bar working domain.');
  }
  const theta = compiled.initialInputAngleRad + inputAngleDeltaRad;
  finite([theta], 'Unwrapped input angle');
  if (inputAngleDeltaRad && theta === compiled.initialInputAngleRad) {
    fail('numeric', 'Initial angle cannot preserve the requested input increment.');
  }
  const r = raw(compiled, theta);
  const betaDelta = r.beta - compiled.initialCouplerAngleRad;
  const psiDelta = r.psi - compiled.initialOutputAngleRad;
  const betaVelocity = r.betap * inputAngularVelocityRadPerSec;
  const psiVelocity = r.psip * inputAngularVelocityRadPerSec;
  finite([betaDelta, psiDelta, betaVelocity, psiVelocity], 'Four-bar output');
  return {
    model: 'ideal-kinematics',
    inputAngleRad: theta,
    inputAngleDeltaRad,
    inputPinMm: r.B,
    outputPinMm: r.C,
    inputPinDerivativeMmPerRad: r.Bp,
    outputPinDerivativeMmPerRad: r.Cp,
    couplerAngleRad: r.beta,
    outputAngleRad: r.psi,
    couplerAngleDeltaRad: betaDelta,
    outputAngleDeltaRad: psiDelta,
    couplerAngularVelocityRadPerSec: betaVelocity,
    outputAngularVelocityRadPerSec: psiVelocity,
    elbowHeightMm: r.H,
  };
}
