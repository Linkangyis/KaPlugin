import test from 'node:test';
import assert from 'node:assert/strict';
import { createPartGeometry, normalizeProfile, pointInRing, signedArea } from '../src/core/geometry';
import { generateInternalSpurGear, inspectInternalSpurPair } from '../src/mechanics/internal-gear-profile';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import type { Vec2 } from '../src/core/types';
const near = (a: number, b: number, eps = 1e-10) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const segmentDistance = (p: Vec2, a: Vec2, b: Vec2) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

for (const teeth of [60, 80, 120, 200]) {
  test(`${teeth}齿内圈用真实带齿孔保留内齿材料、真实厚度和环桥`, () => {
    const ring = generateInternalSpurGear({ teeth, moduleMm: 2, backlashMm: 0.12, minimumBridgeMm: 2 });
    near(ring.metrics.pitchDiameterMm, teeth * 2);
    near(ring.metrics.tipDiameterMm, 2 * teeth - 4);
    near(ring.metrics.rootDiameterMm, 2 * teeth + 5);
    assert.equal(ring.holes.length, 1);
    assert.ok(signedArea(ring.outline) > 0);
    assert.ok(signedArea(ring.holes[0]) < 0);
    assert.equal(pointInRing([0, 0], ring.holes[0]), 1);
    assert.deepEqual(normalizeProfile(ring), { outline: ring.outline, holes: ring.holes });
    assert.ok(ring.metrics.rimLigamentMm >= 2);
    assert.ok(ring.metrics.tipToothThicknessMm > 0.2);
    assert.ok(ring.metrics.certifiedMaxChordErrorMm <= 0.01 + 1e-12);
    const g = createPartGeometry({ ...ring, thickness: 4 });
    g.computeBoundingBox();
    near(g.boundingBox!.min.z, -2);
    near(g.boundingBox!.max.z, 2);
    g.dispose();
  });
}

test('内齿渐开线采用独立Cartesian计算验证整分段误差，不在基圆内外推', () => {
  const ring = generateInternalSpurGear({ teeth: 80, moduleMm: 2, backlashMm: 0.12 });
  for (const s of ring.segments.filter((s) => s.tooth === 0 && s.kind === 'involute')) {
    const n = s.endIndex - s.startIndex;
    const rb = ring.metrics.baseDiameterMm / 2;
    for (let i = 0; i < n; i++) {
      for (let f = 0; f <= 1; f += 1 / 32) {
        const t = s.parameterStart + ((s.parameterEnd - s.parameterStart) * (i + f)) / n;
        const x = rb * (Math.cos(t) + t * Math.sin(t));
        const y = rb * (Math.sin(t) - t * Math.cos(t));
        const sign = s.side === 'left' ? -1 : 1;
        const angle = sign * ring.metrics.halfBaseToothAngleRad;
        const point: Vec2 = [
          x * Math.cos(angle) - sign * y * Math.sin(angle),
          x * Math.sin(angle) + sign * y * Math.cos(angle),
        ];
        assert.ok(
          segmentDistance(
            point,
            ring.nominalHole[s.startIndex + i],
            ring.nominalHole[s.startIndex + i + 1],
          ) <=
            s.certifiedChordErrorMm + 1e-10,
        );
      }
    }
  }
  const step = ring.nominalHole.length / 80;
  const a = (2 * Math.PI) / 80;
  assert.ok(Number.isInteger(step));
  ring.nominalHole.forEach(([x, y], i) => {
    const target = ring.nominalHole[(i + step) % ring.nominalHole.length];
    near(x * Math.cos(a) - y * Math.sin(a), target[0]);
    near(x * Math.sin(a) + y * Math.cos(a), target[1]);
  });
  const rimStep = ring.outline.length / 80;
  assert.ok(Number.isInteger(rimStep));
  ring.outline.forEach(([x, y], i) => {
    const target = ring.outline[(i + rimStep) % ring.outline.length];
    near(x * Math.cos(a) - y * Math.sin(a), target[0]);
    near(x * Math.sin(a) + y * Math.cos(a), target[1]);
  });
  assert.throws(() => generateInternalSpurGear({ teeth: 33, moduleMm: 2 }), /基圆/);
  assert.throws(
    () => generateInternalSpurGear({ teeth: 80, moduleMm: 2, rimWidthMm: 1, minimumBridgeMm: 2 }),
    /外环/,
  );
  assert.throws(() => generateInternalSpurGear({ teeth: 80, moduleMm: 2, backlashMm: 4 }), /齿顶/);
});

for (const [small, large] of [
  [20, 80],
  [30, 60],
]) {
  test(`${small}↔${large}内啮合同向一齿周期完整材料证明且错相位不能通过`, () => {
    const ring = generateInternalSpurGear({ teeth: large, moduleMm: 2, backlashMm: 0.12 });
    const pinion = generateSpurGear({ teeth: small, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 6 });
    const result = inspectInternalSpurPair(ring, pinion);
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.ok(result.guaranteedClearanceMm! > 0);
    assert.ok(result.theoreticalContactRatio > 1);
    const wrong = inspectInternalSpurPair(ring, pinion, { initialPinionAngleRad: 0 });
    assert.equal(wrong.status, 'failed');
    assert.ok(wrong.witness!.intersectionAreaMm2 > 1);
    const tooCloseToRim = inspectInternalSpurPair(ring, pinion, {
      centerDistanceMm: result.centerDistanceMm + 1,
    });
    assert.equal(tooCloseToRim.status, 'failed');
    assert.ok(tooCloseToRim.witness!.intersectionAreaMm2 > 0);
    assert.equal(inspectInternalSpurPair(ring, pinion, { maxIntervals: 1 }).status, 'incomplete');
  });
}

test('低外齿数/过小齿差及未实现压力角干涉条件明确失败或未完成', () => {
  const risky = inspectInternalSpurPair(
    generateInternalSpurGear({ teeth: 60, moduleMm: 2, backlashMm: 0.12 }),
    generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12 }),
  );
  assert.equal(risky.status, 'failed');
  assert.ok(risky.diagnostics.some((d) => d.code === 'INTERNAL_INVOLUTE_INTERFERENCE'));
  const close = inspectInternalSpurPair(
    generateInternalSpurGear({ teeth: 60, moduleMm: 2, backlashMm: 0.12 }),
    generateSpurGear({ teeth: 52, moduleMm: 2, backlashMm: 0.12 }),
    { maxIntervals: 1 },
  );
  assert.equal(close.status, 'failed');
  assert.ok(close.diagnostics.some((d) => d.code === 'INTERNAL_TOOTH_DIFFERENCE_INTERFERENCE'));
  const unknown = inspectInternalSpurPair(
    generateInternalSpurGear({ teeth: 80, moduleMm: 2, backlashMm: 0.12, pressureAngleDeg: 25 }),
    generateSpurGear({ teeth: 30, moduleMm: 2, backlashMm: 0.12, pressureAngleDeg: 25 }),
  );
  assert.equal(unknown.status, 'incomplete');
  assert.ok(unknown.diagnostics.some((d) => d.code === 'INTERNAL_TROCHOID_CONDITION_UNIMPLEMENTED'));
});
