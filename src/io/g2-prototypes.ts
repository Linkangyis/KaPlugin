import type { Joint, Part, Project, Vec3 } from '../core/types';
import { createProject } from '../core/defaults';
import { localToWorld, worldToLocal } from '../core/geometry';
import { DEFAULT_MANUFACTURING } from '../manufacturing/model';
import { generateBearingFrame, generateLaminatedShaft } from '../mechanics/board-components';
import { generateBoardMechanismModule } from '../mechanics/board-modules';
import { generateRackProfile } from '../mechanics/rack-profile';
import { generateSpurGear } from '../mechanics/gear-profile';
import { generateInternalSpurGear } from '../mechanics/internal-gear-profile';
import { createEmptyMechanics } from '../mechanics/model';
import { createEmptyMechanicsG2 } from '../mechanics/g2-model';
import { geometryDigest, recipeDigest, stampGeneratedGear } from '../mechanics/generation-stamp';
export { camProject } from './g2-cam-prototype';
export { fourBarProject } from './g2-fourbar-prototype';
import { applyG2PrototypeStocks } from './g2-prototype-stocks';

const circle = (radius: number): [number, number][] =>
  Array.from({ length: 128 }, (_, i) => [
    radius * Math.cos((i * 2 * Math.PI) / 128),
    radius * Math.sin((i * 2 * Math.PI) / 128),
  ]);
export const profilePart = (
  id: string,
  outline: Part['outline'],
  holes: Part['holes'],
  position: Vec3,
  phase = 0,
): Part => ({
  id,
  code: id,
  name: id,
  outline,
  holes,
  position,
  rotation: [0, 0, (phase * 180) / Math.PI],
  thickness: 3,
  stockId: 'wood-3mm',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: 'actual all-board fixture',
});
function glue(a: Part, b: Part, point: Vec3, id: string): Joint {
  return {
    id,
    name: id,
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: worldToLocal(a, point),
    anchorB: worldToLocal(b, point),
    clearance: 0,
    notes: 'opposing real face glue',
  };
}

/** Actual backed rotating ring. Its pinion axle/support is on the FRONT face;
 * otherwise a rear pinion shaft would cross the rotating full backing plate.
 * Frames are explicitly clamped for this ideal runtime test, not load-approved. */
export async function internalProject(): Promise<Project> {
  const p = createProject('real backed internal20/80');
  p.settings.defaultThickness = 3;
  p.materials[0].id = 'wood';
  p.stocks = [
    {
      id: 'wood-3mm',
      name: '3mm wood',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        process: 'laser',
        materialThickness: 3,
        minBridge: 2,
        minFeature: 1,
      },
    },
  ];
  applyG2PrototypeStocks(p);
  const m = (p.mechanics = createEmptyMechanics());
  const g2 = (m.g2 = createEmptyMechanicsG2());
  for (const [index, position] of [
    [0, [0, 120, 45]],
    [1, [60, 120, 0]],
  ] as [number, Vec3][]) {
    const context = {
      prefix: `AX${index}`,
      center: position,
      stockId: 'wood-3mm',
      materialId: 'wood',
      thicknessMm: 3,
    };
    const shaft = generateLaminatedShaft(context, { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 });
    const frame = generateBearingFrame(
      { ...context, prefix: `SEAT${index}` },
      {
        shaftDiameterMm: 12,
        radialClearanceMm: 0.2,
        shaftLengthMm: 30,
        axialClearanceMm: 0.2,
        supportWidthMm: 40,
        supportHeightMm: 220,
        baseWidthMm: 40,
        baseDepthMm: 70,
      },
    );
    p.parts.push(...shaft.parts, ...frame.parts);
    p.joints.push(...shaft.glueJoints, ...frame.glueJoints);
    m.bodies.push(
      {
        id: `rotor${index}`,
        name: 'real rotor',
        role: 'rotor',
        partIds: shaft.parts.map((part) => part.id),
        referencePartId: shaft.parts[0].id,
        fixedSourceJointIds: shaft.glueJoints.map((j) => j.id),
      },
      {
        id: `frame${index}`,
        name: 'real fixed board support',
        role: 'frame',
        partIds: frame.parts.map((part) => part.id),
        referencePartId: frame.parts[0].id,
        fixedSourceJointIds: frame.glueJoints.map((j) => j.id),
      },
    );
    m.shafts.push({
      id: `shaft${index}`,
      name: 'all-board shaft',
      bodyId: `rotor${index}`,
      axis: {
        originMm: worldToLocal(shaft.parts[0], position),
        axisUnit: [0, 0, 1],
        zeroDirectionUnit: [1, 0, 0],
      },
      journalPartIds: shaft.shaftPartIds,
      corePartIds: [],
      hubPartIds: [],
      collarPartIds: shaft.collarPartIds,
      initialAngleRad: 0,
    });
    m.motionJoints.push({
      id: `bearing${index}`,
      name: 'true double board bearing',
      type: 'revolute',
      bodyAId: `frame${index}`,
      bodyBId: `rotor${index}`,
      anchorAmm: worldToLocal(frame.parts[0], position),
      anchorBmm: worldToLocal(shaft.parts[0], position),
      axisAUnit: [0, -1, 0],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: frame.supportPartIds.map((supportPartId) => ({
        supportPartId,
        holeIndex: 0,
        journalPartIds: shaft.shaftPartIds.filter((id) => {
          const journal = shaft.parts.find((part) => part.id === id)!;
          const support = frame.parts.find((part) => part.id === supportPartId)!;
          return (
            Math.min(journal.position[2] + 1.5, support.position[2] + 1.5) -
              Math.max(journal.position[2] - 1.5, support.position[2] - 1.5) >
            1e-8
          );
        }),
        radialClearanceMm: 0.2,
      })),
      axialStops: shaft.collarPartIds.map((movingPartId, i) => ({
        direction: i ? 'negative' : 'positive',
        movingPartId,
        supportPartId: frame.supportPartIds[i],
        allowanceMm: 0.2,
      })),
    });
  }
  const get = (id: string) => p.parts.find((part) => part.id === id)!;
  const rotor = (i: number) => m.bodies.find((body) => body.id === `rotor${i}`)!;
  const ext = generateSpurGear({
    teeth: 20,
    moduleMm: 2,
    pressureAngleDeg: 20,
    boreDiameterMm: 12.4,
    backlashMm: 0.12,
  });
  const pinion = profilePart('PINION-PART', ext.outline, ext.holes, [0, 120, 25.5], Math.PI / 20);
  const int = generateInternalSpurGear({
    teeth: 80,
    moduleMm: 2,
    pressureAngleDeg: 20,
    backlashMm: 0.12,
    minimumBridgeMm: 2,
    minimumFeatureMm: 1,
  });
  const ring = profilePart('RING-PART', int.outline, int.holes, [60, 120, 25.5]);
  const back = profilePart(
    'REAL-RING-BACK',
    circle(int.metrics.outerDiameterMm / 2),
    [circle(6.2)],
    [60, 120, 19.5],
  );
  const spacer = profilePart(
    'REAL-RING-SPACER',
    circle(int.metrics.outerDiameterMm / 2),
    [circle(83)],
    [60, 120, 22.5],
  );
  const pinionCollar = get(m.shafts[0].collarPartIds[0]);
  const ringCollar = get(m.shafts[1].collarPartIds[1]);
  const bonds = [
    glue(pinionCollar, pinion, localToWorld(pinion, [8, 0, 1.5]), 'pinion-real-rear-face'),
    glue(ringCollar, back, [68, 120, 18], 'ring-back-on-hub'),
    glue(back, spacer, [144, 120, 21], 'rim-spacer-lower'),
    glue(spacer, ring, [144, 120, 24], 'rim-spacer-upper'),
  ];
  p.parts.push(pinion, back, spacer, ring);
  p.joints.push(...bonds);
  rotor(0).partIds.push(pinion.id);
  rotor(0).fixedSourceJointIds.push(bonds[0].id);
  rotor(1).partIds.push(back.id, spacer.id, ring.id);
  rotor(1).fixedSourceJointIds.push(...bonds.slice(1).map((j) => j.id));
  m.shafts[0].hubPartIds.push(pinion.id);
  m.shafts[1].hubPartIds.push(back.id, spacer.id, ring.id);
  m.gears.push({
    id: 'PINION',
    name: 'true pinion',
    type: 'external-spur',
    partId: pinion.id,
    shaftId: 'shaft0',
    phaseRad: Math.PI / 20,
    parameters: ext.parameters,
    generation: await stampGeneratedGear(pinion, ext.parameters),
  });
  g2.internalGears.push({
    id: 'RING',
    name: 'true ring with board backing',
    type: 'internal-spur',
    partId: ring.id,
    stockId: 'wood-3mm',
    shaftId: 'shaft1',
    fixedBodyId: null,
    phaseRad: 0,
    parameters: int.parameters,
    generation: {
      generatorVersion: int.generatorVersion,
      geometryDigest: await geometryDigest(ring),
      recipeDigest: await recipeDigest('internal-spur', int.parameters, int.generatorVersion),
      attachment: 'parametric',
    },
  });
  g2.internalMeshes.push({
    id: 'INNER-MESH',
    name: 'actual internal contact',
    type: 'internal',
    pinionGearId: 'PINION',
    internalGearId: 'RING',
    phaseDifferenceRad: Math.PI,
  });
  m.drives.push({
    id: 'hand-input',
    name: 'finite ideal hand drive',
    type: 'revolute-velocity',
    shaftId: 'shaft0',
    jointId: 'bearing0',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  m.requiredFeatures = ['external-spur', 'board-shaft', 'internal-spur'];
  m.mechanisms.push({
    id: 'actual-inner',
    name: 'actual board internal mechanism',
    bodyIds: m.bodies.map((b) => b.id),
    shaftIds: m.shafts.map((s) => s.id),
    gearIds: ['PINION'],
    meshIds: [],
    motionJointIds: m.motionJoints.map((j) => j.id),
    driveIds: ['hand-input'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['frame0', 'frame1'],
    internalGearIds: ['RING'],
    internalMeshIds: ['INNER-MESH'],
  });
  return p;
}

export async function rackProject(teeth = 21): Promise<Project> {
  const p = createProject('actual bounded board rack');
  p.settings.defaultThickness = 3;
  p.materials[0].id = 'wood';
  p.stocks = [
    {
      id: 'wood-3mm',
      name: '3mm wood',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        process: 'laser',
        materialThickness: 3,
        minBridge: 2,
        minFeature: 1,
      },
    },
  ];
  applyG2PrototypeStocks(p);
  const m = (p.mechanics = createEmptyMechanics());
  const g2 = (m.g2 = createEmptyMechanicsG2());
  const guide = generateBoardMechanismModule(
    {
      prefix: 'RACK-GUIDE',
      center: [0, 75, 0],
      thicknessMm: 3,
      stockId: 'wood-3mm',
      materialId: 'wood',
      minimumBridgeMm: 2,
    },
    {
      type: 'slider-guide',
      travelMm: 20,
      sliderWidthMm: 14,
      sliderLengthMm: 18,
      railWidthMm: 8,
      pinHoleDiameterMm: 8.4,
    },
  );
  const slider = guide.parts.find((part) => part.id.endsWith('-slider'))!;
  const frameGroup = guide.rigidGroups.find((group) => group.role === 'frame')!;
  const rackProfile = generateRackProfile({
    teeth,
    moduleMm: 2,
    backlashMm: 0.12,
    minimumBridgeMm: 2,
    minimumFeatureMm: 1,
  });
  const rack = profilePart('ACTUAL-RACK', rackProfile.outline, rackProfile.holes, [0, 80, 9]);
  const spacers = [3, 6].map((z, i) =>
    profilePart(
      'RACK-GLUED-SPACER-' + i,
      [
        [-8, -2],
        [8, -2],
        [8, 2],
        [-8, 2],
      ],
      [],
      [0, 73, z],
    ),
  );
  const stack = [slider, ...spacers, rack];
  const bonds = stack
    .slice(1)
    .map((b, i) => glue(stack[i], b, [6, 73, b.position[2] - 1.5], 'rack-real-stack-' + i));
  p.parts.push(...guide.parts, ...spacers, rack);
  p.joints.push(...guide.glueJoints, ...bonds);
  m.bodies.push(
    {
      id: 'RACK-FRAME',
      name: 'actual guide frame',
      role: 'frame',
      partIds: frameGroup.partIds,
      referencePartId: frameGroup.referencePartId,
      fixedSourceJointIds: frameGroup.fixedSourceJointIds,
    },
    {
      id: 'RACK-SLIDER',
      name: 'actual glued rack and slider',
      role: 'slider',
      partIds: stack.map((part) => part.id),
      referencePartId: slider.id,
      fixedSourceJointIds: bonds.map((j) => j.id),
    },
  );
  m.generatedModules.push({
    id: 'RACK-GUIDE-RECIPE',
    name: 'real cuttable guide recipe',
    recipe: guide.recipe,
    partIds: guide.parts.map((part) => part.id),
    sourceJointIds: guide.glueJoints.map((j) => j.id),
    referencePartId: guide.referencePartId,
    moduleId: null,
    generatorVersion: guide.generatorVersion,
    partGeometryDigests: await Promise.all(
      guide.parts.map(async (part) => ({ partId: part.id, geometryDigest: await geometryDigest(part) })),
    ),
    attachment: 'parametric',
  });
  const centre: Vec3 = [0, 100, 28.5];
  const rotor = generateLaminatedShaft(
    { prefix: 'RACK-PINION', center: centre, stockId: 'wood-3mm', materialId: 'wood', thicknessMm: 3 },
    { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
  );
  const frame = generateBearingFrame(
    { prefix: 'RACK-PINION-SEAT', center: centre, stockId: 'wood-3mm', materialId: 'wood', thicknessMm: 3 },
    {
      shaftDiameterMm: 12,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0.2,
      supportWidthMm: 40,
      supportHeightMm: 160,
      baseWidthMm: 40,
      baseDepthMm: 70,
    },
  );
  const phase = -Math.PI / 2 + Math.PI / 20 + (teeth % 2 ? 0 : Math.PI / 20);
  const profile = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 12.4 });
  const pinion = profilePart('ACTUAL-RACK-PINION', profile.outline, profile.holes, [0, 100, 9], phase);
  const collar = rotor.parts.find((part) => part.id === rotor.collarPartIds[0])!;
  const mount = glue(collar, pinion, localToWorld(pinion, [8, 0, 1.5]), 'rack-pinion-real-mount');
  p.parts.push(...rotor.parts, ...frame.parts, pinion);
  p.joints.push(...rotor.glueJoints, ...frame.glueJoints, mount);
  m.bodies.push(
    {
      id: 'RACK-ROTOR',
      name: 'real pinion and shaft',
      role: 'rotor',
      partIds: [...rotor.parts.map((part) => part.id), pinion.id],
      referencePartId: rotor.parts[0].id,
      fixedSourceJointIds: [...rotor.glueJoints.map((j) => j.id), mount.id],
    },
    {
      id: 'RACK-AXIS-FRAME',
      name: 'clamped actual pinion supports',
      role: 'frame',
      partIds: frame.parts.map((part) => part.id),
      referencePartId: frame.parts[0].id,
      fixedSourceJointIds: frame.glueJoints.map((j) => j.id),
    },
  );
  m.shafts.push({
    id: 'RACK-INPUT-SHAFT',
    name: 'real pinion input',
    bodyId: 'RACK-ROTOR',
    axis: {
      originMm: worldToLocal(rotor.parts[0], centre),
      axisUnit: [0, 0, 1],
      zeroDirectionUnit: [1, 0, 0],
    },
    journalPartIds: rotor.shaftPartIds,
    collarPartIds: rotor.collarPartIds,
    corePartIds: [],
    hubPartIds: [pinion.id],
    initialAngleRad: 0,
  });
  m.motionJoints.push(
    {
      id: 'RACK-ACTUAL-GUIDE',
      name: 'true finite guide',
      type: 'prismatic',
      bodyAId: 'RACK-FRAME',
      bodyBId: 'RACK-SLIDER',
      anchorAmm: worldToLocal(
        guide.parts.find((part) => part.id === frameGroup.referencePartId)!,
        slider.position,
      ),
      anchorBmm: [0, 0, 0],
      axisAUnit: [1, 0, 0],
      axisBUnit: [1, 0, 0],
      limitsMm: [-10, 10],
      guidePartIds: frameGroup.partIds,
      movingPartIds: [slider.id],
      runningClearanceMm: 0.2,
    },
    {
      id: 'RACK-ACTUAL-BEARING',
      name: 'true pinion bearing',
      type: 'revolute',
      bodyAId: 'RACK-AXIS-FRAME',
      bodyBId: 'RACK-ROTOR',
      anchorAmm: worldToLocal(frame.parts[0], centre),
      anchorBmm: worldToLocal(rotor.parts[0], centre),
      axisAUnit: [0, -1, 0],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: frame.supportPartIds.map((supportPartId) => ({
        supportPartId,
        holeIndex: 0,
        journalPartIds: rotor.shaftPartIds.filter((id) => {
          const journal = rotor.parts.find((part) => part.id === id)!;
          const support = frame.parts.find((part) => part.id === supportPartId)!;
          return (
            Math.min(journal.position[2] + 1.5, support.position[2] + 1.5) -
              Math.max(journal.position[2] - 1.5, support.position[2] - 1.5) >
            1e-8
          );
        }),
        radialClearanceMm: 0.2,
      })),
      axialStops: rotor.collarPartIds.map((movingPartId, i) => ({
        direction: i ? 'negative' : 'positive',
        movingPartId,
        supportPartId: frame.supportPartIds[i],
        allowanceMm: 0.2,
      })),
    },
  );
  m.gears.push({
    id: 'RACK-PINION-GEAR',
    name: 'actual pinion',
    type: 'external-spur',
    partId: pinion.id,
    shaftId: 'RACK-INPUT-SHAFT',
    phaseRad: phase,
    parameters: profile.parameters,
    generation: await stampGeneratedGear(pinion, profile.parameters),
  });
  g2.racks.push({
    id: 'RACK-PROFILE',
    name: 'true bounded rack',
    type: 'rack',
    partId: rack.id,
    stockId: 'wood-3mm',
    bodyId: 'RACK-SLIDER',
    prismaticJointId: 'RACK-ACTUAL-GUIDE',
    parameters: rackProfile.parameters,
    generation: {
      generatorVersion: rackProfile.generatorVersion,
      geometryDigest: await geometryDigest(rack),
      recipeDigest: await recipeDigest('rack', rackProfile.parameters, rackProfile.generatorVersion),
      attachment: 'parametric',
    },
  });
  g2.rackMeshes.push({
    id: 'RACK-ACTUAL-MESH',
    name: 'actual rack pinion contact',
    type: 'rack-pinion',
    pinionGearId: 'RACK-PINION-GEAR',
    rackId: 'RACK-PROFILE',
    travelSign: 1,
    phaseInvariantRad: Math.atan2(Math.sin(20 * phase), Math.cos(20 * phase)),
  });
  m.drives.push({
    id: 'RACK-DRIVE',
    name: 'finite hand input',
    type: 'revolute-velocity',
    shaftId: 'RACK-INPUT-SHAFT',
    jointId: 'RACK-ACTUAL-BEARING',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  m.requiredFeatures = ['external-spur', 'board-shaft', 'slider-crank', 'rack-pinion'];
  m.mechanisms.push({
    id: 'actual-rack',
    name: 'actual board rack mechanism',
    bodyIds: m.bodies.map((b) => b.id),
    shaftIds: m.shafts.map((s) => s.id),
    gearIds: ['RACK-PINION-GEAR'],
    meshIds: [],
    motionJointIds: m.motionJoints.map((j) => j.id),
    driveIds: ['RACK-DRIVE'],
    sliderCrankIds: [],
    generatedModuleIds: ['RACK-GUIDE-RECIPE'],
    frameBodyIds: ['RACK-FRAME', 'RACK-AXIS-FRAME'],
    rackIds: ['RACK-PROFILE'],
    rackMeshIds: ['RACK-ACTUAL-MESH'],
  });
  return p;
}

export async function planetaryProject(): Promise<Project> {
  const p = createProject('actual all-board40/20/80 planetary');
  p.settings.defaultThickness = 3;
  p.materials[0].id = 'wood';
  p.stocks = [
    {
      id: 'wood-3mm',
      name: '3mm wood',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        process: 'laser',
        materialThickness: 3,
        minBridge: 2,
        minFeature: 1,
      },
    },
  ];
  applyG2PrototypeStocks(p);
  const m = (p.mechanics = createEmptyMechanics());
  const g2 = (m.g2 = createEmptyMechanicsG2());
  const centre: Vec3 = [0, 123, 0];
  const frame = generateBearingFrame(
    { prefix: 'CARRIER-SEAT', center: centre, stockId: 'wood-3mm', materialId: 'wood', thicknessMm: 3 },
    {
      shaftDiameterMm: 24,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0,
      supportWidthMm: 100,
      supportHeightMm: 240,
      baseWidthMm: 220,
      baseDepthMm: 140,
    },
  );
  p.parts.push(...frame.parts);
  p.joints.push(...frame.glueJoints);
  m.bodies.push({
    id: 'FRAME',
    name: 'one actual glued frame',
    role: 'frame',
    partIds: frame.parts.map((part) => part.id),
    referencePartId: frame.parts[0].id,
    fixedSourceJointIds: frame.glueJoints.map((j) => j.id),
  });
  const addBody = (id: string, parts: Part[], bonds: Joint[]) => {
    p.parts.push(...parts);
    p.joints.push(...bonds);
    m.bodies.push({
      id,
      name: id,
      role: 'rotor',
      partIds: parts.map((part) => part.id),
      referencePartId: parts[0].id,
      fixedSourceJointIds: bonds.map((j) => j.id),
    });
  };
  const append = (bodyId: string, parts: Part[], bonds: Joint[]) => {
    const b = m.bodies.find((b) => b.id === bodyId)!;
    p.parts.push(...parts);
    p.joints.push(...bonds);
    b.partIds.push(...parts.map((p) => p.id));
    b.fixedSourceJointIds.push(...bonds.map((j) => j.id));
  };
  const refs = (id: string) =>
    p.parts.find((part) => part.id === m.bodies.find((b) => b.id === id)!.referencePartId)!;
  const carrierRings = Array.from({ length: 10 }, (_, i) =>
    profilePart('CARRIER-JOURNAL-' + i, circle(12), [circle(6.2)], [0, 123, (i - 4.5) * 3]),
  );
  const carrierCollars = [-16.5, 16.5].map((z, i) =>
    profilePart('CARRIER-COLLAR-' + i, circle(16), [circle(6.2)], [0, 123, z]),
  );
  const carrierBonds = carrierRings
    .slice(1)
    .map((b, i) => glue(carrierRings[i], b, [10, 123, b.position[2] - 1.5], 'carrier-stack-' + i));
  carrierBonds.push(
    glue(carrierCollars[0], carrierRings[0], [10, 123, -15], 'carrier-lower-collar'),
    glue(carrierRings.at(-1)!, carrierCollars[1], [10, 123, 15], 'carrier-upper-collar'),
  );
  addBody('CARRIER', [...carrierRings, ...carrierCollars], carrierBonds);
  const carrierSpacers = [19.5, 22.5, 25.5].map((z, i) =>
    profilePart('CARRIER-HUB-' + i, circle(16), [circle(10.2)], [0, 123, z]),
  );
  const orbit = Array.from({ length: 3 }, (_, i): Vec3 => [
    60 * Math.cos((i * 2 * Math.PI) / 3),
    123 + 60 * Math.sin((i * 2 * Math.PI) / 3),
    28.5,
  ]);
  const plate = profilePart(
    'ACTUAL-CARRIER-PLATE',
    circle(75),
    [
      circle(12.2),
      ...orbit.map((point) =>
        circle(4.2).map(([x, y]): [number, number] => [x + point[0], y + point[1] - 123]),
      ),
    ],
    [0, 123, 28.5],
  );
  const chain = [carrierCollars[1], ...carrierSpacers, plate];
  append(
    'CARRIER',
    [...carrierSpacers, plate],
    chain
      .slice(1)
      .map((b, i) => glue(chain[i], b, [14, 123, b.position[2] - 1.5], 'carrier-plate-bridge-' + i)),
  );
  const sun = generateLaminatedShaft(
    { prefix: 'SUN', center: centre, stockId: 'wood-3mm', materialId: 'wood', thicknessMm: 3 },
    { diameterMm: 12, layerCount: 14, collarDiameterMm: 20 },
  );
  addBody('SUN', sun.parts, sun.glueJoints);
  const sunHub = [25.5, 28.5, 31.5, 34.5, 37.5].map((z, i) =>
    profilePart('SUN-HUB-' + i, circle(10), [circle(6.2)], [0, 123, z]),
  );
  const sunProfile = generateSpurGear({ teeth: 40, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 12.4 });
  const sunGear = profilePart('ACTUAL-SUN-GEAR', sunProfile.outline, sunProfile.holes, [0, 123, 40.5]);
  const sunCollars = sun.collarPartIds.map((id) => sun.parts.find((part) => part.id === id)!);
  const schain = [sunCollars[1], ...sunHub, sunGear];
  append(
    'SUN',
    [...sunHub, sunGear],
    schain.slice(1).map((b, i) => glue(schain[i], b, [8, 123, b.position[2] - 1.5], 'sun-front-stack-' + i)),
  );
  const ringProfile = generateInternalSpurGear({
    teeth: 80,
    moduleMm: 2,
    backlashMm: 0.12,
    minimumBridgeMm: 2,
    minimumFeatureMm: 1,
  });
  const ring = profilePart('ACTUAL-FIXED-RING', ringProfile.outline, ringProfile.holes, [0, 123, 40.5]);
  const mount = Array.from({ length: 8 }, (_, i) =>
    profilePart(
      'RING-REAL-MOUNT-' + i,
      [
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
      ],
      [],
      [0, 209, 16.5 + i * 3],
    ),
  );
  const frontSeat = frame.parts.find((part) => part.id === frame.supportPartIds[1])!;
  const mountChain = [frontSeat, ...mount, ring];
  append(
    'FRAME',
    [...mount, ring],
    mountChain
      .slice(1)
      .map((b, i) => glue(mountChain[i], b, [0, 209, b.position[2] - 1.5], 'fixed-ring-real-face-' + i)),
  );
  const coverage = (ids: string[], support: Part) =>
    ids.filter((id) => {
      const part = p.parts.find((p) => p.id === id)!;
      return (
        Math.min(part.position[2] + 1.5, support.position[2] + 1.5) -
          Math.max(part.position[2] - 1.5, support.position[2] - 1.5) >
        1e-8
      );
    });
  const shaft = (
    id: string,
    bodyId: string,
    point: Vec3,
    journals: string[],
    collars: string[],
    hubs: string[],
  ) =>
    m.shafts.push({
      id,
      name: id,
      bodyId,
      axis: {
        originMm: worldToLocal(refs(bodyId), point),
        axisUnit: [0, 0, 1],
        zeroDirectionUnit: [1, 0, 0],
      },
      journalPartIds: journals,
      collarPartIds: collars,
      corePartIds: [],
      hubPartIds: hubs,
      initialAngleRad: 0,
    });
  shaft(
    'CARRIER-SHAFT',
    'CARRIER',
    centre,
    carrierRings.map((p) => p.id),
    carrierCollars.map((p) => p.id),
    [...carrierSpacers, plate].map((p) => p.id),
  );
  shaft(
    'SUN-SHAFT',
    'SUN',
    centre,
    sun.shaftPartIds,
    sun.collarPartIds,
    [...sunHub, sunGear].map((p) => p.id),
  );
  m.motionJoints.push({
    id: 'CARRIER-BEARING',
    name: 'actual carrier support',
    type: 'revolute',
    bodyAId: 'FRAME',
    bodyBId: 'CARRIER',
    anchorAmm: worldToLocal(refs('FRAME'), centre),
    anchorBmm: worldToLocal(refs('CARRIER'), centre),
    axisAUnit: [0, -1, 0],
    axisBUnit: [0, 0, 1],
    limitsRad: null,
    bearingSeats: frame.supportPartIds.map((id) => ({
      supportPartId: id,
      holeIndex: 0,
      journalPartIds: coverage(
        carrierRings.map((p) => p.id),
        p.parts.find((p) => p.id === id)!,
      ),
      radialClearanceMm: 0.2,
    })),
    axialStops: carrierCollars.map((part, i) => ({
      direction: i ? 'negative' : 'positive',
      movingPartId: part.id,
      supportPartId: frame.supportPartIds[i],
      allowanceMm: 0,
    })),
  });
  m.motionJoints.push({
    id: 'SUN-BEARING',
    name: 'actual nested sun bearing',
    type: 'revolute',
    bodyAId: 'CARRIER',
    bodyBId: 'SUN',
    anchorAmm: worldToLocal(refs('CARRIER'), centre),
    anchorBmm: worldToLocal(refs('SUN'), centre),
    axisAUnit: [0, 0, 1],
    axisBUnit: [0, 0, 1],
    limitsRad: null,
    bearingSeats: carrierCollars.map((support) => ({
      supportPartId: support.id,
      holeIndex: 0,
      journalPartIds: coverage(sun.shaftPartIds, support),
      radialClearanceMm: 0.2,
    })),
    axialStops: sunCollars.map((part, i) => ({
      direction: i ? 'negative' : 'positive',
      movingPartId: part.id,
      supportPartId: carrierCollars[i].id,
      allowanceMm: 3,
    })),
  });
  m.gears.push({
    id: 'SUN-GEAR',
    name: 'actual sun gear',
    type: 'external-spur',
    partId: sunGear.id,
    shaftId: 'SUN-SHAFT',
    phaseRad: 0,
    parameters: sunProfile.parameters,
    generation: await stampGeneratedGear(sunGear, sunProfile.parameters),
  });
  const planetRecords = [];
  for (let i = 0; i < 3; i++) {
    const point: Vec3 = [orbit[i][0], orbit[i][1], 33];
    const bodyId = 'PLANET-BODY-' + i;
    const gen = generateLaminatedShaft(
      { prefix: 'PLANET-' + i, center: point, stockId: 'wood-3mm', materialId: 'wood', thicknessMm: 3 },
      { diameterMm: 8, layerCount: 4, collarDiameterMm: 14 },
    );
    const profile = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 0 });
    const phase = Math.PI / 20 + i * 2 * Math.PI;
    const gear = gen.parts.find((part) => part.id === gen.collarPartIds[1])!;
    gear.outline = profile.outline;
    gear.holes = profile.holes;
    gear.rotation = [0, 0, (phase * 180) / Math.PI];
    gear.name = 'solid board gear is the actual front endcap';
    addBody(bodyId, gen.parts, gen.glueJoints);
    const journal = gen.parts.find((part) => part.id === gen.shaftPartIds[1])!;
    const collar = profilePart(
      'PLANET-EDGE-COLLAR-' + i,
      circle(7),
      [journal.outline.map((p) => [...p])],
      [point[0], point[1], 31.5],
    );
    const a = journal.outline[0];
    const b = journal.outline[1];
    const edgePoint = localToWorld(journal, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0]);
    append(bodyId, [collar], [glue(journal, collar, edgePoint, 'planet-real-edge-glue-' + i)]);
    shaft('PLANET-SHAFT-' + i, bodyId, point, gen.shaftPartIds, [gen.collarPartIds[0], collar.id], [gear.id]);
    m.motionJoints.push({
      id: 'PLANET-PIN-' + i,
      name: 'actual carrier pin',
      type: 'revolute',
      bodyAId: 'CARRIER',
      bodyBId: bodyId,
      anchorAmm: worldToLocal(refs('CARRIER'), orbit[i]),
      anchorBmm: worldToLocal(refs(bodyId), orbit[i]),
      axisAUnit: [0, 0, 1],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: [
        {
          supportPartId: plate.id,
          holeIndex: i + 1,
          journalPartIds: coverage(gen.shaftPartIds, plate),
          radialClearanceMm: 0.2,
        },
      ],
      axialStops: [
        {
          direction: 'positive',
          movingPartId: gen.collarPartIds[0],
          supportPartId: plate.id,
          allowanceMm: 0,
        },
        { direction: 'negative', movingPartId: collar.id, supportPartId: plate.id, allowanceMm: 0 },
      ],
    });
    m.gears.push({
      id: 'PLANET-GEAR-' + i,
      name: 'actual planetary plate',
      type: 'external-spur',
      partId: gear.id,
      shaftId: 'PLANET-SHAFT-' + i,
      phaseRad: phase,
      parameters: profile.parameters,
      generation: await stampGeneratedGear(gear, profile.parameters),
    });
    planetRecords.push({
      gearId: 'PLANET-GEAR-' + i,
      shaftId: 'PLANET-SHAFT-' + i,
      carrierJointId: 'PLANET-PIN-' + i,
      carrierSupportPartId: plate.id,
      carrierHoleIndex: i + 1,
    });
  }
  g2.internalGears.push({
    id: 'RING',
    name: 'actual grounded ring',
    type: 'internal-spur',
    partId: ring.id,
    stockId: 'wood-3mm',
    shaftId: null,
    fixedBodyId: 'FRAME',
    phaseRad: 0,
    parameters: ringProfile.parameters,
    generation: {
      generatorVersion: ringProfile.generatorVersion,
      geometryDigest: await geometryDigest(ring),
      recipeDigest: await recipeDigest('internal-spur', ringProfile.parameters, ringProfile.generatorVersion),
      attachment: 'parametric',
    },
  });
  g2.planetaries.push({
    id: 'ACTUAL-PLANETARY',
    name: 'actual40/20/80 board system',
    type: 'standard-planetary',
    sunGearId: 'SUN-GEAR',
    ringGearId: 'RING',
    carrierBodyId: 'CARRIER',
    carrierShaftId: 'CARRIER-SHAFT',
    carrierAxisJointId: 'CARRIER-BEARING',
    inputMember: 'sun',
    fixedMember: 'ring',
    planets: planetRecords,
  });
  m.drives.push({
    id: 'real-input',
    name: 'actual hand input',
    type: 'revolute-velocity',
    shaftId: 'SUN-SHAFT',
    jointId: 'SUN-BEARING',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  m.requiredFeatures = ['external-spur', 'board-shaft', 'internal-spur', 'planetary'];
  m.mechanisms.push({
    id: 'actual-planetary',
    name: 'actual all-board planetary',
    bodyIds: m.bodies.map((b) => b.id),
    shaftIds: m.shafts.map((s) => s.id),
    gearIds: m.gears.map((g) => g.id),
    meshIds: [],
    motionJointIds: m.motionJoints.map((j) => j.id),
    driveIds: ['real-input'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['FRAME'],
    internalGearIds: ['RING'],
    planetaryIds: ['ACTUAL-PLANETARY'],
  });
  return p;
}
