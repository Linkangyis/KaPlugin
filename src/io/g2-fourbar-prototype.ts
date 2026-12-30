import type { Joint, Part, Project, Vec2, Vec3 } from '../core/types';
import { createProject } from '../core/defaults';
import { localToWorld, worldToLocal, rectangle } from '../core/geometry';
import { DEFAULT_MANUFACTURING } from '../manufacturing/model';
import { generateBearingFrame, generateLaminatedShaft } from '../mechanics/board-components';
import { createEmptyMechanics } from '../mechanics/model';
import { createEmptyMechanicsG2 } from '../mechanics/g2-model';
import { compileFourBar, sampleFourBar } from '../mechanics/purefourbar';
import { applyG2PrototypeStocks } from './g2-prototype-stocks';

const circle = (r: number): Vec2[] =>
  Array.from({ length: 128 }, (_, i) => [
    r * Math.cos((i * 2 * Math.PI) / 128),
    r * Math.sin((i * 2 * Math.PI) / 128),
  ]);
/** Actual 3mm cut boards, with 8mm main shafts and 4mm pin stacks. The small
 * input arm cannot accommodate a 12.4+8.4mm hole pair 10mm apart. */
export async function fourBarProject(): Promise<Project> {
  const p = createProject('全板件 40/10/40/30 四杆');
  const m = (p.mechanics = createEmptyMechanics());
  const g2 = (m.g2 = createEmptyMechanicsG2());
  p.settings.defaultThickness = 3;
  p.materials[0].id = 'wood';
  p.stocks = [
    {
      id: 'wood-3mm',
      name: '3mm birch',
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
  const part = (id: string, outline: Vec2[], holes: Vec2[][], position: Vec3, angle = 0): Part => ({
    id,
    code: id,
    name: id,
    outline,
    holes,
    position,
    rotation: [0, 0, (angle * 180) / Math.PI],
    thickness: 3,
    stockId: 'wood-3mm',
    materialId: 'wood',
    moduleId: null,
    visible: true,
    locked: false,
    notes: '真实可切板件',
  });
  const glue = (a: Part, b: Part, world: Vec3, id: string): Joint => ({
    id,
    name: id,
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: worldToLocal(a, world),
    anchorB: worldToLocal(b, world),
    clearance: 0,
    notes: '实际相对板面胶接，销孔及转动面禁止涂胶',
  });
  const theta = 0.2;
  const compiled = compileFourBar({
    groundLengthMm: 40,
    inputLengthMm: 10,
    couplerLengthMm: 40,
    outputLengthMm: 30,
    branch: 'positive',
    initialInputAngleRad: theta,
    inputAngleRangeRad: [theta, theta + 2 * Math.PI],
  });
  const zero = sampleFourBar(compiled, 0);
  const points = {
    input: [0, 78, 0] as Vec3,
    output: [40, 78, 0] as Vec3,
    pinA: [zero.inputPinMm[0], 78 + zero.inputPinMm[1], 34.5] as Vec3,
    pinB: [zero.outputPinMm[0], 78 + zero.outputPinMm[1], 34.5] as Vec3,
  };
  const globalBase = part('FOUR-GROUND', rectangle(-50, -50, 100, 100), [], [20, 1.5, 0]);
  globalBase.rotation = [-90, 0, 0];
  p.parts.push(globalBase);
  const frameParts = [globalBase];
  const frameBonds: Joint[] = [];
  for (const [index, key, radius, angle, crankZ] of [
    [0, 'input', 10, theta, 19.5],
    [1, 'output', 30, zero.outputAngleRad, 25.5],
  ] as const) {
    const center = points[key];
    const prefix = 'FOUR-' + key.toUpperCase();
    const ctx = { prefix, center, thicknessMm: 3, stockId: 'wood-3mm', materialId: 'wood' };
    const shaft = generateLaminatedShaft(ctx, { diameterMm: 8, layerCount: 10, collarDiameterMm: 12 });
    const stand = generateBearingFrame(
      { ...ctx, prefix: prefix + '-SEAT' },
      {
        shaftDiameterMm: 8,
        radialClearanceMm: 0.2,
        shaftLengthMm: 30,
        axialClearanceMm: 0.2,
        supportWidthMm: 40,
        supportHeightMm: 144,
        baseWidthMm: 40,
        baseDepthMm: 70,
      },
    );
    frameParts.push(...stand.parts);
    frameBonds.push(
      ...stand.glueJoints,
      glue(globalBase, stand.parts[0], [center[0], 3, 0], prefix + '-BASE-BOND'),
    );
    const crank = part(
      prefix + '-CRANK',
      rectangle(-7, -7, radius + 14, 14),
      [circle(4.2), circle(2.2).map(([x, y]): Vec2 => [x + radius, y])],
      [center[0], center[1], crankZ],
      angle,
    );
    const members = [...shaft.parts];
    const bonds = [...shaft.glueJoints];
    let previous = shaft.parts.find((part) => part.id === shaft.collarPartIds[1])!;
    for (let z = 19.5; z < crankZ; z += 3) {
      const hub = part(prefix + '-HUB-' + z, circle(6.3), [circle(4.2)], [center[0], center[1], z], angle);
      members.push(hub);
      bonds.push(glue(previous, hub, localToWorld(hub, [4, 4, -1.5]), prefix + '-HUB-BOND-' + z));
      previous = hub;
    }
    members.push(crank);
    bonds.push(glue(previous, crank, localToWorld(crank, [4, 4, -1.5]), prefix + '-CRANK-BOND'));
    const pin = points[index === 0 ? 'pinA' : 'pinB'];
    const layerCount = (34.5 - crankZ) / 3 + 1;
    const pinCenter: [number, number, number] = [pin[0], pin[1], (crankZ + 34.5) / 2];
    const pinStack = generateLaminatedShaft(
      { ...ctx, prefix: prefix + '-TIP', center: pinCenter, rotation: [0, 0, (angle * 180) / Math.PI] },
      { diameterMm: 4, layerCount, collarDiameterMm: 7 },
    );
    const pinLower = pinStack.parts.find((part) => part.id === pinStack.collarPartIds[0])!;
    const pinUpper = pinStack.parts.find((part) => part.id === pinStack.collarPartIds[1])!;
    members.push(...pinStack.parts);
    bonds.push(
      ...pinStack.glueJoints,
      glue(pinLower, crank, localToWorld(crank, [radius, 3, -1.5]), prefix + '-TIP-TO-ARM'),
    );
    previous = crank;
    let lastWasher: Part | undefined;
    for (let z = crankZ + 3; z < 34.5; z += 3) {
      const washer = part(
        prefix + '-TIP-WASHER-' + z,
        circle(4.3),
        [circle(2.2)],
        [pin[0], pin[1], z],
        angle,
      );
      members.push(washer);
      bonds.push(
        glue(previous, washer, localToWorld(washer, [0, 3, -1.5]), prefix + '-TIP-WASHER-BOND-' + z),
      );
      previous = lastWasher = washer;
    }
    p.parts.push(...members);
    p.joints.push(...bonds);
    m.bodies.push({
      id: prefix + '-BODY',
      name: '实际' + key + '轴和臂及销',
      role: 'rotor',
      partIds: members.map((part) => part.id),
      referencePartId: shaft.parts[0].id,
      fixedSourceJointIds: bonds.map((b) => b.id),
    });
    m.shafts.push({
      id: prefix + '-SHAFT',
      name: '实际8mm叠片轴',
      bodyId: prefix + '-BODY',
      axis: {
        originMm: worldToLocal(shaft.parts[0], center),
        axisUnit: [0, 0, 1],
        zeroDirectionUnit: [1, 0, 0],
      },
      journalPartIds: shaft.shaftPartIds,
      collarPartIds: shaft.collarPartIds,
      corePartIds: [],
      hubPartIds: [crank.id],
      initialAngleRad: angle,
    });
    m.motionJoints.push({
      id: prefix + '-FRAME-JOINT',
      name: '真实双孔座主轴',
      type: 'revolute',
      bodyAId: 'FOUR-FRAME',
      bodyBId: prefix + '-BODY',
      anchorAmm: worldToLocal(globalBase, center),
      anchorBmm: worldToLocal(shaft.parts[0], center),
      axisAUnit: [0, -1, 0],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: stand.supportPartIds.map((supportPartId) => ({
        supportPartId,
        holeIndex: 0,
        journalPartIds: shaft.shaftPartIds.filter((id) => {
          const layer = members.find((p) => p.id === id)!;
          const support = stand.parts.find((p) => p.id === supportPartId)!;
          return (
            Math.min(layer.position[2] + 1.5, support.position[2] + 1.5) -
              Math.max(layer.position[2] - 1.5, support.position[2] - 1.5) >
            1e-8
          );
        }),
        radialClearanceMm: 0.2,
      })),
      axialStops: shaft.collarPartIds.map((movingPartId, i) => ({
        direction: i ? 'negative' : 'positive',
        movingPartId,
        supportPartId: stand.supportPartIds[i],
        allowanceMm: 0.2,
      })),
    });
    m.motionJoints.push({
      id: prefix + '-PIN-JOINT',
      name: '真实4mm板销与自由连杆',
      type: 'revolute',
      bodyAId: 'FOUR-COUPLER-BODY',
      bodyBId: prefix + '-BODY',
      anchorAmm: index === 0 ? [0, 0, 0] : [40, 0, 0],
      anchorBmm: worldToLocal(shaft.parts[0], pin),
      axisAUnit: [0, 0, 1],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: [
        {
          supportPartId: 'FOUR-COUPLER',
          holeIndex: index,
          journalPartIds: pinStack.shaftPartIds.filter(
            (id) => Math.abs(pinStack.parts.find((part) => part.id === id)!.position[2] - 34.5) < 3 - 1e-8,
          ),
          radialClearanceMm: 0.2,
        },
      ],
      axialStops: [
        {
          direction: 'positive',
          movingPartId: lastWasher!.id,
          supportPartId: 'FOUR-COUPLER',
          allowanceMm: 0,
        },
        { direction: 'negative', movingPartId: pinUpper.id, supportPartId: 'FOUR-COUPLER', allowanceMm: 0 },
      ],
    });
  }
  const rod = part(
    'FOUR-COUPLER',
    rectangle(-6, -6, 52, 12),
    [circle(2.2), circle(2.2).map(([x, y]): Vec2 => [x + 40, y])],
    points.pinA,
    zero.couplerAngleRad,
  );
  p.parts.push(...frameParts.filter((part) => part !== globalBase), rod);
  p.joints.push(...frameBonds);
  m.bodies.push(
    {
      id: 'FOUR-FRAME',
      name: '一体真实底座与孔架',
      role: 'frame',
      partIds: frameParts.map((p) => p.id),
      referencePartId: globalBase.id,
      fixedSourceJointIds: frameBonds.map((j) => j.id),
    },
    {
      id: 'FOUR-COUPLER-BODY',
      name: '自由连杆板件',
      role: 'link',
      partIds: [rod.id],
      referencePartId: rod.id,
      fixedSourceJointIds: [],
    },
  );
  m.drives.push({
    id: 'FOUR-HAND-DRIVE',
    name: '手摇输入',
    type: 'revolute-velocity',
    shaftId: 'FOUR-INPUT-SHAFT',
    jointId: 'FOUR-INPUT-FRAME-JOINT',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
    velocityGainPerSec: 400,
  });
  g2.fourBars = [
    {
      id: 'FOUR-REAL-LINKAGE',
      name: '全板件四杆',
      type: 'four-bar',
      frameBodyId: 'FOUR-FRAME',
      inputShaftId: 'FOUR-INPUT-SHAFT',
      couplerBodyId: 'FOUR-COUPLER-BODY',
      outputShaftId: 'FOUR-OUTPUT-SHAFT',
      inputFrameJointId: 'FOUR-INPUT-FRAME-JOINT',
      inputCouplerJointId: 'FOUR-INPUT-PIN-JOINT',
      couplerOutputJointId: 'FOUR-OUTPUT-PIN-JOINT',
      outputFrameJointId: 'FOUR-OUTPUT-FRAME-JOINT',
      groundLengthMm: 40,
      inputLengthMm: 10,
      couplerLengthMm: 40,
      outputLengthMm: 30,
      branch: 'positive',
      inputAngleRangeRad: [theta, theta + 2 * Math.PI],
    },
  ];
  m.requiredFeatures = ['board-shaft', 'linkage'];
  m.mechanisms.push({
    id: 'actual-fourbar',
    name: '全板件四杆样件',
    bodyIds: m.bodies.map((b) => b.id),
    shaftIds: m.shafts.map((s) => s.id),
    gearIds: [],
    meshIds: [],
    motionJointIds: m.motionJoints.map((j) => j.id),
    driveIds: ['FOUR-HAND-DRIVE'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['FOUR-FRAME'],
    fourBarIds: ['FOUR-REAL-LINKAGE'],
  });
  return p;
}
