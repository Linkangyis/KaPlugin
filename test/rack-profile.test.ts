import test from 'node:test';
import assert from 'node:assert/strict';
import { createPartGeometry, normalizeProfile, signedArea } from '../src/core/geometry';
import { generateRackProfile, inspectRackPinionPair } from '../src/mechanics/rack-profile';
import { generateSpurGear } from '../src/mechanics/gear-profile';

test('齿条输出真实直线齿面/孔/背板，标准节距和可制造桥宽由参数控制', () => {
  const rack = generateRackProfile({
    teeth: 15,
    moduleMm: 2,
    backlashMm: 0.12,
    backingDepthMm: 10,
    minimumBridgeMm: 2,
    mountingHoles: [
      { center: [-20, -7.5], diameterMm: 4 },
      { center: [20, -7.5], diameterMm: 4 },
    ],
  });
  assert.equal(rack.metrics.pitchMm, 2 * Math.PI);
  assert.equal(rack.metrics.lengthMm, 30 * Math.PI);
  assert.equal(rack.metrics.pitchToothThicknessMm, Math.PI - 0.06);
  assert.ok(rack.metrics.rootToothThicknessMm > 2);
  assert.ok(rack.metrics.tipToothThicknessMm > 0.2);
  assert.deepEqual(normalizeProfile(rack), { outline: rack.outline, holes: rack.holes });
  assert.ok(signedArea(rack.outline) > 0);
  assert.ok(rack.holes.every((h) => signedArea(h) < 0));
  assert.ok(rack.metrics.certifiedMaxChordErrorMm <= 0.01);
  assert.equal(rack.outline.filter(([, y]) => y === 2).length, 30);
  const geometry = createPartGeometry({ ...rack, thickness: 3 });
  geometry.computeBoundingBox();
  assert.equal(geometry.boundingBox!.min.z, -1.5);
  assert.equal(geometry.boundingBox!.max.z, 1.5);
  geometry.dispose();
});

test('齿条尖薄、窄切口、孔桥、尺寸及精度明确拒绝', () => {
  const base = { teeth: 15, moduleMm: 2 };
  assert.throws(() => generateRackProfile({ ...base, teeth: 1.5 }), /齿数/);
  assert.throws(() => generateRackProfile({ ...base, moduleMm: NaN }), /有限/);
  assert.throws(() => generateRackProfile({ ...base, backlashMm: 4 }), /齿顶/);
  assert.throws(() => generateRackProfile({ ...base, minimumFeatureMm: 2 }), /齿顶/);
  assert.throws(() => generateRackProfile({ ...base, pressureAngleDeg: 30, minimumFeatureMm: 0.5 }), /切口/);
  assert.throws(() => generateRackProfile({ ...base, backingDepthMm: 1, minimumBridgeMm: 2 }), /背板/);
  assert.throws(
    () => generateRackProfile({ ...base, mountingHoles: [{ center: [0, -3], diameterMm: 4 }] }),
    /孔.*桥不足/,
  );
  assert.throws(
    () =>
      generateRackProfile({
        ...base,
        mountingHoles: [
          { center: [0, -7], diameterMm: 4 },
          { center: [4, -7], diameterMm: 4 },
        ],
      }),
    /孔之间/,
  );
  assert.throws(() => generateRackProfile({ ...base, chordToleranceMm: 0.5 }), /误差/);
  assert.throws(() => generateRackProfile({ ...base, profileShift: 0.2 }), /零变位/);
});

test('齿条/20齿外轮一齿周期具有连续材料分离证明，错相位/短中心与预算不足不能通过', () => {
  const rack = generateRackProfile({ teeth: 15, moduleMm: 2, backlashMm: 0.12 });
  const pinion = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 6 });
  const result = inspectRackPinionPair(rack, pinion);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.ok(result.certifiedIntervals > 20);
  assert.ok(result.guaranteedClearanceMm! > 0);
  assert.equal(inspectRackPinionPair(rack, pinion, { initialPinionAngleRad: -Math.PI / 2 }).status, 'failed');
  assert.equal(inspectRackPinionPair(rack, pinion, { pinionHeightMm: 19 }).status, 'failed');
  assert.equal(inspectRackPinionPair(rack, pinion, { maxIntervals: 1 }).status, 'incomplete');
  assert.equal(inspectRackPinionPair(rack, pinion, { cancelled: () => true }).status, 'cancelled');
  assert.equal(
    inspectRackPinionPair(rack, pinion, { inputAngleDeltaRad: 2 * Math.PI }).status,
    'incomplete',
    'a finite rack leaving the mesh must not pass as separated material',
  );
  assert.throws(() => inspectRackPinionPair(rack, generateSpurGear({ teeth: 20, moduleMm: 3 })), /相同模数/);
});

test('偶数齿条和反向一齿行程同样有明确相位与连续证明', () => {
  const rack = generateRackProfile({ teeth: 16, moduleMm: 2, backlashMm: 0.12 });
  const pinion = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12 });
  assert.equal(
    inspectRackPinionPair(rack, pinion, { inputAngleDeltaRad: (-2 * Math.PI) / 20 }).status,
    'passed',
  );
});
