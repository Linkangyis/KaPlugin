import assert from 'node:assert/strict';
import test from 'node:test';
import polygonClipping from 'polygon-clipping';
import { createPartGeometry, normalizeProfile, pointInRing, signedArea } from '../src/core/geometry';
import type { Vec2 } from '../src/core/types';
import {
  generateSpurGear,
  type GeneratedSpurGear,
  type SpurGearCurveSegment,
} from '../src/mechanics/gear-profile';
import { inspectRotatingProfiles, type RotatingProfile2D } from '../src/mechanics/continuous-rotation';

const TAU = 2 * Math.PI;
const near = (actual: number, expected: number, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
const distanceToSegment = (p: Vec2, a: Vec2, b: Vec2) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/** Independent Cartesian involute evaluator (generator uses polar t-atan(t)). */
const exactCurvePoint = (gear: GeneratedSpurGear, segment: SpurGearCurveSegment, parameter: number): Vec2 => {
  const { metrics: k, parameters: p } = gear;
  const center = (segment.tooth * TAU) / p.teeth;
  if (segment.kind === 'involute') {
    const rb = k.baseDiameterMm / 2;
    const t = parameter;
    const x = rb * (Math.cos(t) + t * Math.sin(t));
    const y = rb * (Math.sin(t) - t * Math.cos(t));
    const s = segment.side === 'left' ? 1 : -1;
    const angle = center - s * k.halfBaseToothAngleRad;
    return [x * Math.cos(angle) - s * y * Math.sin(angle), x * Math.sin(angle) + s * y * Math.cos(angle)];
  }
  const radius = segment.kind === 'tip-circle' ? k.outerDiameterMm / 2 : k.rootDiameterMm / 2;
  return [radius * Math.cos(parameter), radius * Math.sin(parameter)];
};

for (const teeth of [20, 40, 60]) {
  test(`真实 ${teeth} 齿渐开线输出板件轮廓、孔、标准圆径和有限实体`, () => {
    const result = generateSpurGear({ teeth, moduleMm: 2, boreDiameterMm: 12, backlashMm: 0.12 });
    const { metrics: k } = result;
    near(k.pitchDiameterMm, 2 * teeth);
    near(k.outerDiameterMm, 2 * (teeth + 2));
    near(k.rootDiameterMm, 2 * (teeth - 2.5));
    near(k.baseDiameterMm, 2 * teeth * Math.cos(Math.PI / 9));
    near(k.pitchToothThicknessMm, Math.PI - 0.06);
    assert.equal(result.segments.filter((s) => s.kind === 'tip-circle').length, teeth);
    assert.equal(result.segments.filter((s) => s.kind === 'involute').length, 2 * teeth);
    assert.ok(k.tipToothThicknessMm > 1);
    assert.ok(k.rootToothThicknessMm > 3);
    assert.ok(k.certifiedMaxChordErrorMm <= 0.01 + 1e-12);
    assert.deepEqual(normalizeProfile(result), { outline: result.outline, holes: result.holes });
    assert.ok(signedArea(result.outline) > 0);
    assert.ok(signedArea(result.holes[0]) < 0);
    assert.equal(pointInRing([0, 0], result.outline), 1);
    assert.equal(result.outline.length, k.outlineVertexCount);
    assert.notDeepEqual(result.outline[0], result.outline.at(-1));
    const mesh = createPartGeometry({ ...result, thickness: 3 });
    mesh.computeBoundingBox();
    near(mesh.boundingBox!.min.z, -1.5);
    near(mesh.boundingBox!.max.z, 1.5);
    assert.ok(mesh.getAttribute('position').array.every(Number.isFinite));
    mesh.dispose();
  });
}

test('默认 0.01 mm 的整个分段误差界由解析二阶导与圆弧弓高约束，并用独立曲线检验', () => {
  const gear = generateSpurGear({ teeth: 20, moduleMm: 2, boreDiameterMm: 12 });
  for (const segment of gear.segments.filter((s) => s.tooth === 0 && s.kind !== 'root-relief')) {
    const indexes = Array.from(
      { length: segment.endIndex - segment.startIndex + 1 },
      (_, i) => segment.startIndex + i,
    );
    const n = indexes.length - 1;
    assert.ok(segment.certifiedChordErrorMm <= gear.parameters.chordToleranceMm + 1e-12);
    for (let i = 0; i < n; i++) {
      const a = gear.outline[indexes[i]];
      const b = gear.outline[indexes[i + 1]];
      for (let fraction = 0; fraction <= 1; fraction += 1 / 32) {
        const t =
          segment.parameterStart + ((segment.parameterEnd - segment.parameterStart) * (i + fraction)) / n;
        const point = exactCurvePoint(gear, segment, t);
        assert.ok(distanceToSegment(point, a, b) <= segment.certifiedChordErrorMm + 1e-11);
      }
    }
  }
  const refined = generateSpurGear({ teeth: 20, moduleMm: 2, chordToleranceMm: 0.001 });
  assert.ok(refined.metrics.certifiedMaxChordErrorMm <= 0.001);
  assert.ok(refined.outline.length > gear.outline.length);
});

test('根圆小于基圆时单独使用径向根段，根圆在基圆外时从真实根圆开始渐开线', () => {
  const small = generateSpurGear({ teeth: 20, moduleMm: 2 });
  assert.equal(small.rootTransition, 'radial-relief');
  assert.equal(small.metrics.involuteStartParameter, 0);
  const relief = small.segments.find((s) => s.kind === 'root-relief')!;
  const a = small.outline[relief.startIndex];
  const b = small.outline[relief.endIndex];
  near(Math.hypot(...a), small.metrics.rootDiameterMm / 2);
  near(Math.hypot(...b), small.metrics.baseDiameterMm / 2);
  near(a[0] * b[1] - a[1] * b[0], 0);
  assert.match(small.diagnostics[0].message, /不等同滚刀齿根/);
  const large = generateSpurGear({ teeth: 60, moduleMm: 2 });
  assert.equal(large.rootTransition, 'involute-to-root');
  assert.ok(large.metrics.involuteStartParameter > 0);
  assert.equal(large.segments.filter((s) => s.kind === 'root-relief').length, 0);
});

test('变位改变真实齿厚与圆径，侧隙与轴孔分别调整，不含刀缝补偿', () => {
  const base = generateSpurGear({ teeth: 20, moduleMm: 2 });
  const shifted = generateSpurGear({ teeth: 20, moduleMm: 2, profileShift: 0.3 });
  near(shifted.metrics.outerDiameterMm - base.metrics.outerDiameterMm, 1.2);
  near(shifted.metrics.rootDiameterMm - base.metrics.rootDiameterMm, 1.2);
  near(
    shifted.metrics.pitchToothThicknessMm - base.metrics.pitchToothThicknessMm,
    1.2 * Math.tan(Math.PI / 9),
  );
  const clear = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.2, boreDiameterMm: 12 });
  near(base.metrics.pitchToothThicknessMm - clear.metrics.pitchToothThicknessMm, 0.1);
  near(clear.metrics.outerDiameterMm, base.metrics.outerDiameterMm);
  assert.equal(clear.holes.length, 1);
  near(Math.hypot(...clear.holes[0][0]), 6);
});

test('无效根切、尖齿、过薄、孔边距与非有限参数明确拒绝，不能生成外观正常的坏轮廓', () => {
  assert.throws(() => generateSpurGear({ teeth: 17, moduleMm: 2 }), /根切.*18 齿/);
  assert.throws(() => generateSpurGear({ teeth: 20.5, moduleMm: 2 }), /安全整数/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 0 }), /模数/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: NaN }), /有限数值/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, pressureAngleDeg: 31 }), /压力角/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, profileShift: -0.5 }), /根切/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, profileShift: 0.8 }), /变位系数/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, boreDiameterMm: 34.2 }), /轴孔距齿根/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: -1 }), /不能是负数/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 5 }), /齿顶|齿厚/);
  assert.throws(() => generateSpurGear({ teeth: 20, moduleMm: 2, chordToleranceMm: 0.5 }), /低精度/);
  assert.throws(
    () => generateSpurGear({ teeth: 1_000_000, moduleMm: 2, chordToleranceMm: 1e-9 }),
    /一百万轮廓点/,
  );
});

const transformed = (ring: Vec2[], angle: number, dx: number): Vec2[] =>
  ring.map(([x, y]) => [
    x * Math.cos(angle) - y * Math.sin(angle) + dx,
    x * Math.sin(angle) + y * Math.cos(angle),
  ]);
const overlapArea = (a: Vec2[], b: Vec2[]) =>
  polygonClipping
    .intersection([a], [b])
    .reduce(
      (sum, polygon) =>
        sum +
        polygon.reduce(
          (area, ring, index) => area + (index === 0 ? 1 : -1) * Math.abs(signedArea(ring as Vec2[])),
          0,
        ),
      0,
    );

/** G0 regression probes only: finite frames do NOT certify a continuous cycle.
 * The proper cycle checker still needs bounded rotational swept intervals. */
for (const drivenTeeth of [40, 60]) {
  test(`G0 探针：20↔${drivenTeeth} 在正确相位全转采样无材料交叠；错相位/短中心距反例检出`, () => {
    const a = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12 });
    const b = generateSpurGear({ teeth: drivenTeeth, moduleMm: 2, backlashMm: 0.12 });
    const centerDistance = 20 + drivenTeeth;
    let maxOverlap = 0;
    for (let frame = 0; frame <= 240; frame++) {
      const angle = (TAU * frame) / 240;
      maxOverlap = Math.max(
        maxOverlap,
        overlapArea(
          transformed(a.outline, angle, 0),
          transformed(
            b.outline,
            Math.PI + Math.PI / drivenTeeth - (angle * 20) / drivenTeeth,
            centerDistance,
          ),
        ),
      );
    }
    assert.ok(maxOverlap < 1e-9, `正确相位采样交叠 ${maxOverlap} mm²`);
    assert.ok(
      overlapArea(a.outline, transformed(b.outline, Math.PI, centerDistance)) > 1,
      '错相位齿顶碰撞未被识别',
    );
    assert.ok(
      overlapArea(a.outline, transformed(b.outline, Math.PI + Math.PI / drivenTeeth, centerDistance - 2)) >
        0.1,
      '短中心距干涉未被识别',
    );
  });
}

for (const teeth of [20, 40, 60]) {
  test(`${teeth} 齿离散外轮廓本身满足严格一齿角周期，完整区间证明可复用到每次啮合`, () => {
    const gear = generateSpurGear({ teeth, moduleMm: 2, backlashMm: 0.12 });
    const n = gear.outline.length / teeth;
    assert.ok(Number.isSafeInteger(n));
    const rotated = transformed(gear.outline, TAU / teeth, 0);
    for (let i = 0; i < gear.outline.length; i++) {
      const expected = gear.outline[(i + n) % gear.outline.length];
      assert.ok(Math.hypot(rotated[i][0] - expected[0], rotated[i][1] - expected[1]) < 1e-10);
    }
  });
}

/** A proof on each solid, unbored outer polygon proves all actual holed gears:
 * removing any bore/weight-reduction material cannot introduce intersection.
 * Hole patterns need not have tooth symmetry. Each generated OUTER polygon
 * does, as independently tested above, so one tooth interval repeats all the
 * way around the input gear; this is not a sparse whole-turn sample. */
for (const drivenTeeth of [40, 60]) {
  test(`G0 连续认证：20↔${drivenTeeth} 完整一齿周期及全部重复周期分离，失败反例不通过`, () => {
    const a = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12 });
    const b = generateSpurGear({ teeth: drivenTeeth, moduleMm: 2, backlashMm: 0.12 });
    const input: RotatingProfile2D = {
      id: 'input',
      outline: a.outline,
      holes: [],
      center: [0, 0],
      initialAngleRad: 0,
      angleDeltaRad: TAU / 20,
    };
    const output: RotatingProfile2D = {
      id: 'output',
      outline: b.outline,
      holes: [],
      center: [20 + drivenTeeth, 0],
      initialAngleRad: Math.PI + Math.PI / drivenTeeth,
      angleDeltaRad: -TAU / drivenTeeth,
    };
    const report = inspectRotatingProfiles(input, output);
    assert.equal(report.status, 'passed');
    assert.ok(report.certifiedIntervals > 1);
    assert.ok(report.guaranteedClearanceMm! > 0);
    assert.ok(report.minimumMeasuredGapMm > 0.05);
    assert.deepEqual(report.checkedRange, [0, 1]);
    const wrongPhase = inspectRotatingProfiles(input, { ...output, initialAngleRad: Math.PI });
    assert.equal(wrongPhase.status, 'failed');
    assert.ok(wrongPhase.witness!.intersectionAreaMm2 > 1);
    const shortened = inspectRotatingProfiles(input, { ...output, center: [18 + drivenTeeth, 0] });
    assert.equal(shortened.status, 'failed');
    assert.ok(shortened.witness!.intersectionAreaMm2 > 0.1);
    const insufficientBudget = inspectRotatingProfiles(input, output, { maxIntervals: 1 });
    assert.equal(insufficientBudget.status, 'incomplete');
    assert.equal(insufficientBudget.guaranteedClearanceMm, null);
  });
}
