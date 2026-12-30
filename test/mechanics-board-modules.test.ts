import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { localToWorld, normalizeProfile, partArea, pointInRing } from '../src/core/geometry';
import type { Vec3 } from '../src/core/types';
import {
  generateBoardMechanismModule,
  normalizeBoardModuleRecipe,
  type BoardModuleContext,
  type BoardModuleRecipeInput,
  type GeneratedBoardModuleGeometry,
} from '../src/mechanics/board-modules';
import { inspectSolidIntersections, inspectSolidPair } from '../src/manufacturing/solid-inspection';
import { bom } from '../src/io/project';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/model';

const context: BoardModuleContext = {
  prefix: 'BOARD',
  stockId: null,
  materialId: 'wood',
  thicknessMm: 3,
  center: [0, 0, 0],
};
const recipes: BoardModuleRecipeInput[] = [
  { type: 'shaft-stack' },
  { type: 'bearing-support' },
  { type: 'ring' },
  { type: 'ring', purpose: 'washer', discCount: 2 },
  { type: 'ring', purpose: 'collar', boreDiameterMm: 0 },
  { type: 'square-pin' },
  { type: 'crank' },
  { type: 'connecting-rod' },
  { type: 'slider-guide' },
];

function verifyMaterialsAndEvidence(result: GeneratedBoardModuleGeometry) {
  const parts = new Map(result.parts.map((part) => [part.id, part]));
  assert.equal(parts.size, result.parts.length);
  assert.ok(parts.has(result.referencePartId));
  assert.equal(inspectSolidIntersections({ parts: result.parts }).status, 'passed');
  for (const part of result.parts) {
    assert.deepEqual(normalizeProfile(part), { outline: part.outline, holes: part.holes });
    assert.ok(partArea(part) > 0);
    assert.equal(part.thickness, context.thicknessMm);
    assert.equal(part.stockId, context.stockId);
  }
  for (const joint of result.glueJoints) {
    assert.equal(joint.type, 'glue');
    const a = parts.get(joint.partA)!;
    const b = parts.get(joint.partB)!;
    assert.ok(a && b);
    const wa = localToWorld(a, joint.anchorA);
    const wb = localToWorld(b, joint.anchorB);
    assert.ok(Math.hypot(...wa.map((value, axis) => value - wb[axis])) < 1e-8, joint.id);
    for (const [part, anchor] of [
      [a, joint.anchorA],
      [b, joint.anchorB],
    ] as const) {
      assert.ok(Math.abs(anchor[2]) <= part.thickness / 2 + 1e-7, joint.id);
      assert.ok(pointInRing([anchor[0], anchor[1]], part.outline) >= 0, joint.id);
      assert.ok(
        part.holes.every((hole) => pointInRing([anchor[0], anchor[1]], hole) <= 0),
        joint.id,
      );
    }
    const contact = inspectSolidPair(a, b, { contactToleranceMm: 1e-5 });
    assert.equal(contact.intersects, false, joint.id);
    assert.equal(contact.contact, true, joint.id);
  }
  const groupedIds = result.rigidGroups.flatMap((group) => group.partIds);
  assert.deepEqual(
    [...groupedIds].sort(),
    [...parts.keys()].sort(),
    'each manufactured part belongs to exactly one described rigid group',
  );
  for (const group of result.rigidGroups) {
    assert.ok(group.partIds.includes(group.referencePartId));
    const reached = new Set([group.referencePartId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of group.fixedSourceJointIds) {
        const joint = result.glueJoints.find((joint) => joint.id === id)!;
        assert.ok(joint);
        assert.ok(group.partIds.includes(joint.partA) && group.partIds.includes(joint.partB));
        if (reached.has(joint.partA) !== reached.has(joint.partB)) {
          reached.add(joint.partA);
          reached.add(joint.partB);
          changed = true;
        }
      }
    }
    assert.equal(
      reached.size,
      group.partIds.length,
      'membership itself cannot substitute for an actual glue path',
    );
  }
  for (const feature of result.interfaces) {
    assert.ok(feature.axisWorldUnit.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...feature.axisWorldUnit) - 1) < 1e-9);
    if ('partId' in feature) {
      assert.ok(parts.has(feature.partId));
    }
    if (feature.type === 'pin-hole' || feature.type === 'bearing-hole') {
      const part = parts.get(feature.partId)!;
      assert.ok(part.holes[feature.holeIndex]);
      assert.equal(
        pointInRing([feature.anchorLocalMm[0], feature.anchorLocalMm[1]], part.holes[feature.holeIndex]),
        1,
      );
    }
    if (feature.type === 'glue-mount') {
      const part = parts.get(feature.partId)!;
      assert.ok(pointInRing([feature.anchorLocalMm[0], feature.anchorLocalMm[1]], part.outline) >= 0);
      assert.ok(
        part.holes.every(
          (hole) => pointInRing([feature.anchorLocalMm[0], feature.anchorLocalMm[1]], hole) <= 0,
        ),
      );
    }
  }
}

for (const recipe of recipes) {
  test(`all-board ${recipe.type}${recipe.type === 'ring' ? ' ' + (recipe.purpose ?? 'hub') : ''} has real cut/BOM/glue evidence without initial penetration`, () => {
    const result = generateBoardMechanismModule(context, recipe);
    verifyMaterialsAndEvidence(result);
    const project = createProject('Factory BOM');
    project.materials[0].id = context.materialId;
    project.manufacturing = { ...DEFAULT_MANUFACTURING, materialThickness: context.thicknessMm };
    project.parts = result.parts;
    const csv = bom(project);
    assert.equal(csv.split('\r\n').length - 1, result.parts.length);
    for (const part of result.parts) {
      assert.ok(csv.includes(`"${part.code}"`));
    }
  });
}

test('canonical factories apply a rigid placement to every board, axis and physical glue anchor', () => {
  const placement: BoardModuleContext = { ...context, center: [71, 22, -9], rotation: [23, 17, 41] };
  const origin = generateBoardMechanismModule(context, { type: 'slider-guide' });
  const moved = generateBoardMechanismModule(placement, { type: 'slider-guide' });
  for (const [index, part] of origin.parts.entries()) {
    const actual = moved.parts[index];
    assert.deepEqual(actual.outline, part.outline);
    assert.deepEqual(actual.holes, part.holes);
    for (const point of [
      [...part.outline[0], -part.thickness / 2],
      [...part.outline[1], part.thickness / 2],
    ] as Vec3[]) {
      const expected = localToWorld(
        { position: placement.center, rotation: placement.rotation! },
        localToWorld(part, point),
      );
      const value = localToWorld(actual, point);
      assert.ok(Math.hypot(...value.map((v, axis) => v - expected[axis])) < 1e-8);
    }
  }
  assert.equal(inspectSolidIntersections({ parts: moved.parts }).status, 'passed');
  for (const joint of moved.glueJoints) {
    const a = moved.parts.find((part) => part.id === joint.partA)!;
    const b = moved.parts.find((part) => part.id === joint.partB)!;
    const wa = localToWorld(a, joint.anchorA);
    const wb = localToWorld(b, joint.anchorB);
    assert.ok(Math.hypot(...wa.map((v, axis) => v - wb[axis])) < 1e-8);
  }
});

test('square pin has actual square cores, round journal boards with matching holes and two manufactured collars', () => {
  const result = generateBoardMechanismModule(context, { type: 'square-pin' });
  const journal = result.interfaces.find((feature) => feature.type === 'journal')!;
  assert.equal(journal.type, 'journal');
  assert.equal(journal.corePartIds.length, 3);
  assert.equal(journal.journalPartIds.length, 3);
  assert.equal(journal.collarPartIds.length, 2);
  assert.equal(journal.diameterMm, 6);
  assert.equal(journal.lengthMm, 9);
  for (const id of journal.journalPartIds) {
    const part = result.parts.find((part) => part.id === id)!;
    assert.equal(part.holes.length, 1);
    assert.equal(part.holes[0].length, 4);
  }
  assert.equal(result.parts.length, 8);
  assert.equal(result.glueJoints.length, 7);
});

test('crank and rod real pin-hole centers exactly match r10/l40 mathematics and 20 mm stroke', () => {
  const crank = generateBoardMechanismModule(context, { type: 'crank', radiusMm: 10 });
  const rod = generateBoardMechanismModule(
    { ...context, prefix: 'ROD', center: [10, 0, 4] },
    { type: 'connecting-rod', pinDistanceMm: 40 },
  );
  const crankPin = crank.interfaces.find((feature) => feature.type === 'pin-hole')!;
  const rodPins = rod.interfaces.filter((feature) => feature.type === 'pin-hole');
  assert.deepEqual(crankPin.anchorWorldMm, [10, 0, 0]);
  assert.deepEqual(
    rodPins.map((feature) => feature.anchorWorldMm),
    [
      [10, 0, 4],
      [50, 0, 4],
    ],
  );
  assert.equal(crank.metrics.theoreticalSliderStrokeMm, 20);
  const distance = Math.hypot(
    ...rodPins[1].anchorWorldMm.map((v, axis) => v - rodPins[0].anchorWorldMm[axis]),
  );
  assert.equal(distance, 40);
});

test('slider guide physically permits travel, preserves a separate moving body and stops both directions and lifting', () => {
  const result = generateBoardMechanismModule(context, { type: 'slider-guide' });
  const interface_ = result.interfaces.find((feature) => feature.type === 'sliding-guide')!;
  assert.equal(interface_.type, 'sliding-guide');
  const slider = result.parts.find((part) => part.id === interface_.movingPartIds[0])!;
  assert.equal(result.rigidGroups.length, 2);
  assert.ok(
    result.glueJoints.every((joint) => joint.partA !== slider.id && joint.partB !== slider.id),
    'sliding faces are never glued',
  );
  assert.deepEqual(interface_.limitsMm, [-10, 10]);
  const at = (x: number, y = 0, z = 0) =>
    inspectSolidIntersections({
      parts: result.parts.map((part) =>
        part.id === slider.id ? { ...part, position: [x, y, z] as Vec3 } : part,
      ),
    });
  for (const x of [-10, -5, 0, 5, 10]) {
    assert.equal(at(x).status, 'passed', `allowed x=${x}`);
  }
  assert.equal(at(-10.1).status, 'failed');
  assert.equal(at(10.1).status, 'failed');
  assert.equal(at(0, 0.3).status, 'failed');
  assert.equal(at(0, 0, 0.3).status, 'failed');
  assert.equal(at(0, 0, -0.1).status, 'failed');
});

test('stock thickness, named stock/default stock and complete normalization remain manufacturing truth', () => {
  const stock = { ...context, stockId: 'named-2mm', thicknessMm: 2 };
  const shaft = generateBoardMechanismModule(stock, { type: 'shaft-stack', discCount: 7 });
  assert.ok(shaft.parts.every((part) => part.thickness === 2 && part.stockId === 'named-2mm'));
  assert.equal(shaft.metrics.shaftLengthMm, 14);
  const normalized = normalizeBoardModuleRecipe({ type: 'slider-guide' }, context);
  assert.deepEqual(normalizeBoardModuleRecipe(normalized, context), normalized);
  assert.equal(normalized.chordToleranceMm, 0.01);
  const coarse = generateBoardMechanismModule(context, { type: 'crank', chordToleranceMm: 0.01 });
  const fine = generateBoardMechanismModule(context, { type: 'crank', chordToleranceMm: 0.002 });
  assert.ok(fine.parts[0].outline.length > coarse.parts[0].outline.length);
  for (const type of ['square-pin', 'connecting-rod', 'ring', 'crank'] as const) {
    const actualStock = { ...context, minimumBridgeMm: 2 };
    const module = generateBoardMechanismModule(actualStock, { type });
    assert.equal(inspectSolidIntersections({ parts: module.parts }).status, 'passed');
  }
  const actualStock = { ...context, minimumBridgeMm: 2 };
  const pin = generateBoardMechanismModule(actualStock, { type: 'square-pin' }).interfaces.find(
    (feature) => feature.type === 'journal',
  )!;
  assert.equal(pin.type, 'journal');
  for (const type of ['crank', 'connecting-rod', 'slider-guide'] as const) {
    const holes = generateBoardMechanismModule(actualStock, { type }).interfaces.filter(
      (feature) => feature.type === 'pin-hole',
    );
    for (const hole of holes) {
      assert.ok('boreDiameterMm' in hole);
      assert.ok(Math.abs(hole.boreDiameterMm - pin.diameterMm - 0.4) < 1e-10);
    }
  }
  assert.ok(
    generateBoardMechanismModule({ ...context, minimumBridgeMm: 0 }, { type: 'shaft-stack' }).parts.length >
      0,
  );
});

test('slider initial position is actual recipe geometry at either dead centre without changing the guide', () => {
  for (const initialPositionMm of [-10, 0, 10]) {
    const result = generateBoardMechanismModule(context, { type: 'slider-guide', initialPositionMm });
    assert.equal(result.recipe.type, 'slider-guide');
    assert.equal(result.recipe.initialPositionMm, initialPositionMm);
    const feature = result.interfaces.find((feature) => feature.type === 'sliding-guide')!;
    assert.equal(feature.type, 'sliding-guide');
    assert.deepEqual(feature.anchorWorldMm, [0, 0, 0]);
    assert.deepEqual(feature.limitsMm, [-10, 10]);
    assert.deepEqual(result.parts.find((part) => part.id === feature.movingPartIds[0])!.position, [
      initialPositionMm,
      0,
      0,
    ]);
    assert.equal(inspectSolidIntersections({ parts: result.parts }).status, 'passed');
  }
  assert.throws(() =>
    generateBoardMechanismModule(context, { type: 'slider-guide', initialPositionMm: 10.01 }),
  );
});

test('invalid physical dimensions, thin bridges, missing stock and unrepresentable precision are rejected', () => {
  const bad: BoardModuleRecipeInput[] = [
    { type: 'shaft-stack', discCount: 1.5 },
    { type: 'shaft-stack', collarDiameterMm: 12 },
    { type: 'bearing-support', radialClearanceMm: -1 },
    { type: 'ring', outerDiameterMm: 20, boreDiameterMm: 30 },
    { type: 'ring', purpose: 'washer', boreDiameterMm: 0 },
    { type: 'square-pin', widthMm: 0.1 },
    { type: 'square-pin', journalDiameterMm: 2 },
    { type: 'crank', hubBoreDiameterMm: 12.4 },
    { type: 'connecting-rod', pinDistanceMm: 2 },
    { type: 'slider-guide', railWidthMm: 2 },
    { type: 'crank', chordToleranceMm: 1e-300 },
  ];
  for (const recipe of bad) {
    assert.throws(
      () => generateBoardMechanismModule(context, recipe),
      (error) => error instanceof Error,
      JSON.stringify(recipe),
    );
  }
  assert.throws(() => generateBoardMechanismModule({ ...context, stockId: '' }, { type: 'shaft-stack' }));
  assert.throws(() =>
    generateBoardMechanismModule(context, { type: 'shaft-stack', stockId: 'different-stock' }),
  );
  assert.throws(() =>
    generateBoardMechanismModule({ ...context, center: [0, 0] as unknown as Vec3 }, { type: 'ring' }),
  );
});
