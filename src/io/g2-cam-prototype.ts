import type { Joint, Part, Project, Vec2, Vec3 } from '../core/types';
import { createProject } from '../core/defaults';
import { localToWorld, worldToLocal, rectangle } from '../core/geometry';
import { DEFAULT_MANUFACTURING } from '../manufacturing/model';
import { generateBearingFrame, generateLaminatedShaft } from '../mechanics/board-components';
import { generateBoardMechanismModule } from '../mechanics/board-modules';
import { generateInlineRollerCam } from '../mechanics/cam-profile';
import { geometryDigest, recipeDigest } from '../mechanics/generation-stamp';
import { createEmptyMechanics } from '../mechanics/model';
import { createEmptyMechanicsG2 } from '../mechanics/g2-model';
import { applyG2PrototypeStocks } from './g2-prototype-stocks';
const circle = (r: number): Vec2[] =>
  Array.from({ length: 128 }, (_, i) => [
    r * Math.cos((i * 2 * Math.PI) / 128),
    r * Math.sin((i * 2 * Math.PI) / 128),
  ]);
export async function camProject(): Promise<Project> {
  const p = createProject('全板件共线凸轮与自由圆滚轮');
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
  const part = (id: string, outline: Vec2[], holes: Vec2[][], position: Vec3): Part => ({
    id,
    code: id,
    name: id,
    outline,
    holes,
    position,
    rotation: [0, 0, 0],
    thickness: 3,
    stockId: 'wood-3mm',
    materialId: 'wood',
    moduleId: null,
    visible: true,
    locked: false,
    notes: '实际3mm板件',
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
    notes: '实际胶面；运动孔禁止胶合',
  });
  const center: Vec3 = [0, 78, 0];
  const base = part('CAM-GROUND', rectangle(-50, -50, 100, 100), [], [0, 1.5, 0]);
  base.rotation = [-90, 0, 0];
  const stand = generateBearingFrame(
    { prefix: 'CAM-SEAT', center, thicknessMm: 3, materialId: 'wood', stockId: 'wood-3mm' },
    {
      shaftDiameterMm: 8,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0,
      supportWidthMm: 40,
      supportHeightMm: 144,
      baseWidthMm: 40,
      baseDepthMm: 70,
    },
  );
  const rotor = generateLaminatedShaft(
    { prefix: 'CAM-AXIS', center, thicknessMm: 3, materialId: 'wood', stockId: 'wood-3mm' },
    { diameterMm: 8, layerCount: 10, collarDiameterMm: 12 },
  );
  const profile = generateInlineRollerCam({
    baseRadiusMm: 30,
    liftMm: 10,
    rollerRadiusMm: 6,
    boreDiameterMm: 8.4,
    minimumBridgeMm: 2,
  });
  const cam = part('CAM-TRUE-PROFILE', profile.outline, profile.holes, [0, 78, 19.5]);
  const rotorFront = rotor.parts.find((part) => part.id === rotor.collarPartIds[1])!;
  const camBond = glue(rotorFront, cam, [5, 78, 18], 'CAM-TRUE-HUB-GLUE');
  const guide = generateBoardMechanismModule(
    {
      prefix: 'CAM-GUIDE',
      center: [0, 119, 34.5],
      rotation: [0, 0, 90],
      thicknessMm: 3,
      materialId: 'wood',
      stockId: 'wood-3mm',
      minimumBridgeMm: 2,
    },
    {
      type: 'slider-guide',
      travelMm: 10,
      initialPositionMm: -5,
      sliderLengthMm: 18,
      sliderWidthMm: 14,
      pinHoleDiameterMm: 4.4,
      railWidthMm: 8,
    },
  );
  const slider = guide.parts.find((part) => part.id.endsWith('-slider'))!;
  const guideGroup = guide.rigidGroups.find((group) => group.role === 'frame')!;
  const guideBase = guide.parts.find((part) => part.id === guideGroup.referencePartId)!;
  // The travelling pin/endcap really crosses this board layer: cut its complete
  // clearance slot. These are custom real boards, not a false unchanged recipe.
  guideBase.holes = [rectangle(-9.5, -4.5, 19, 9)];
  const pinCenter: Vec3 = [0, 114, 24];
  const pin = generateLaminatedShaft(
    {
      prefix: 'CAM-FOLLOWER-PIN',
      center: pinCenter,
      thicknessMm: 3,
      materialId: 'wood',
      stockId: 'wood-3mm',
    },
    { diameterMm: 4, layerCount: 4, collarDiameterMm: 8.6 },
  );
  const journal = pin.parts.find((part) => part.id === pin.shaftPartIds[1])!;
  const edgeCollar = part(
    'CAM-FOLLOWER-TRUE-EDGE-COLLAR',
    circle(4.3),
    [journal.outline.map((p) => [...p])],
    [0, 114, 22.5],
  );
  const a = journal.outline[0];
  const b = journal.outline[1];
  const edgePoint = localToWorld(journal, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0]);
  const edgeBond = glue(journal, edgeCollar, edgePoint, 'CAM-FOLLOWER-PIN-EDGE-GLUE');
  const pinFront = pin.parts.find((part) => part.id === pin.collarPartIds[1])!;
  const followerBond = glue(pinFront, slider, [3, 114, 33], 'CAM-PIN-TO-FOLLOWER-TRUE-FACE');
  const wheel = part('CAM-FREE-WHEEL', circle(6), [circle(2.2)], [0, 114, 19.5]);
  const mounting = [16.5, 19.5, 22.5, 25.5, 28.5].map((z, i) =>
    part('CAM-GUIDE-TRUE-MOUNT-' + i, rectangle(-1.5, -1.5, 3, 3), [], [9, 134, z]),
  );
  const support = stand.parts.find((part) => part.id === stand.supportPartIds[1])!;
  const chain = [support, ...mounting, guideBase];
  const mountBonds = chain
    .slice(1)
    .map((b, i) => glue(chain[i], b, [9, 134, b.position[2] - 1.5], 'CAM-GUIDE-TRUE-MOUNT-GLUE-' + i));
  const frameParts = [
    base,
    ...stand.parts,
    ...guide.parts.filter((part) => guideGroup.partIds.includes(part.id)),
    ...mounting,
  ];
  const frameBonds = [
    ...stand.glueJoints,
    ...guide.glueJoints,
    ...mountBonds,
    glue(base, stand.parts[0], [0, 3, 0], 'CAM-STAND-TRUE-BASE-GLUE'),
  ];
  const followerParts = [slider, ...pin.parts, edgeCollar];
  const followerBonds = [...pin.glueJoints, edgeBond, followerBond];
  p.parts.push(...frameParts, ...rotor.parts, cam, ...followerParts, wheel);
  p.joints.push(...frameBonds, ...rotor.glueJoints, camBond, ...followerBonds);
  m.bodies.push(
    {
      id: 'CAM-FRAME',
      name: '真实一体板座',
      role: 'frame',
      partIds: frameParts.map((p) => p.id),
      referencePartId: base.id,
      fixedSourceJointIds: frameBonds.map((j) => j.id),
    },
    {
      id: 'CAM-ROTOR',
      name: '凸轮及板轴',
      role: 'rotor',
      partIds: [...rotor.parts.map((p) => p.id), cam.id],
      referencePartId: rotor.parts[0].id,
      fixedSourceJointIds: [...rotor.glueJoints.map((j) => j.id), camBond.id],
    },
    {
      id: 'CAM-FOLLOWER',
      name: '滑块与实际销及挡圈',
      role: 'slider',
      partIds: followerParts.map((p) => p.id),
      referencePartId: slider.id,
      fixedSourceJointIds: followerBonds.map((j) => j.id),
    },
    {
      id: 'CAM-ROLLER',
      name: '独立可转轮板',
      role: 'rotor',
      partIds: [wheel.id],
      referencePartId: wheel.id,
      fixedSourceJointIds: [],
    },
  );
  m.shafts.push(
    {
      id: 'CAM-REAL-SHAFT',
      name: '8mm板轴',
      bodyId: 'CAM-ROTOR',
      axis: {
        originMm: worldToLocal(rotor.parts[0], center),
        axisUnit: [0, 0, 1],
        zeroDirectionUnit: [1, 0, 0],
      },
      journalPartIds: rotor.shaftPartIds,
      collarPartIds: rotor.collarPartIds,
      hubPartIds: [cam.id],
      corePartIds: [],
      initialAngleRad: 0,
    },
    {
      id: 'CAM-FOLLOWER-REAL-PIN',
      name: '从动架持有的4mm板轴',
      bodyId: 'CAM-FOLLOWER',
      axis: { originMm: worldToLocal(slider, pinCenter), axisUnit: [0, 0, 1], zeroDirectionUnit: [0, -1, 0] },
      journalPartIds: pin.shaftPartIds,
      collarPartIds: [pin.collarPartIds[0], edgeCollar.id],
      hubPartIds: [],
      corePartIds: [],
      initialAngleRad: 0,
    },
  );
  m.motionJoints.push(
    {
      id: 'CAM-REAL-BEARING',
      name: '真实双孔座',
      type: 'revolute',
      bodyAId: 'CAM-FRAME',
      bodyBId: 'CAM-ROTOR',
      anchorAmm: worldToLocal(base, center),
      anchorBmm: worldToLocal(rotor.parts[0], center),
      axisAUnit: [0, -1, 0],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: stand.supportPartIds.map((supportPartId) => ({
        supportPartId,
        holeIndex: 0,
        journalPartIds: rotor.shaftPartIds.filter((id) => {
          const part = rotor.parts.find((part) => part.id === id)!;
          const support = stand.parts.find((part) => part.id === supportPartId)!;
          return (
            Math.min(part.position[2] + 1.5, support.position[2] + 1.5) -
              Math.max(part.position[2] - 1.5, support.position[2] - 1.5) >
            1e-8
          );
        }),
        radialClearanceMm: 0.2,
      })),
      axialStops: rotor.collarPartIds.map((movingPartId, i) => ({
        direction: i ? 'negative' : 'positive',
        movingPartId,
        supportPartId: stand.supportPartIds[i],
        allowanceMm: 0,
      })),
    },
    {
      id: 'CAM-REAL-GUIDE',
      name: '真实升回程导轨',
      type: 'prismatic',
      bodyAId: 'CAM-FRAME',
      bodyBId: 'CAM-FOLLOWER',
      anchorAmm: worldToLocal(base, slider.position),
      anchorBmm: [0, 0, 0],
      axisAUnit: [0, 0, 1],
      axisBUnit: [1, 0, 0],
      limitsMm: [0, 10],
      guidePartIds: guideGroup.partIds,
      movingPartIds: [slider.id],
      runningClearanceMm: 0.2,
    },
    {
      id: 'CAM-REAL-WHEEL-PIN',
      name: '真实自由轮孔与从动架板销',
      type: 'revolute',
      bodyAId: 'CAM-ROLLER',
      bodyBId: 'CAM-FOLLOWER',
      anchorAmm: [0, 0, 0],
      anchorBmm: worldToLocal(slider, wheel.position),
      axisAUnit: [0, 0, 1],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: [
        {
          supportPartId: wheel.id,
          holeIndex: 0,
          journalPartIds: [pin.shaftPartIds[0]],
          radialClearanceMm: 0.2,
        },
      ],
      axialStops: [
        {
          direction: 'positive',
          movingPartId: pin.collarPartIds[0],
          supportPartId: wheel.id,
          allowanceMm: 0,
        },
        { direction: 'negative', movingPartId: edgeCollar.id, supportPartId: wheel.id, allowanceMm: 0 },
      ],
    },
  );
  m.drives.push({
    id: 'CAM-HAND-DRIVE',
    name: '实际手摇输入',
    type: 'revolute-velocity',
    shaftId: 'CAM-REAL-SHAFT',
    jointId: 'CAM-REAL-BEARING',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  g2.cams.push({
    id: 'CAM-ACTUAL-DESIGN',
    name: '真实共线凸轮',
    type: 'inline-roller-cam',
    partId: cam.id,
    stockId: 'wood-3mm',
    shaftId: 'CAM-REAL-SHAFT',
    fixedBodyId: null,
    phaseRad: 0,
    parameters: profile.parameters,
    generation: {
      generatorVersion: profile.generatorVersion,
      geometryDigest: await geometryDigest(cam),
      recipeDigest: await recipeDigest('inline-roller-cam', profile.parameters, profile.generatorVersion),
      attachment: 'parametric',
    },
  });
  g2.camFollowers = [
    {
      id: 'CAM-TRUE-FOLLOWER-CONSTRAINT',
      name: '实际可转轮与重力回程假设',
      type: 'inline-roller-follower',
      camId: 'CAM-ACTUAL-DESIGN',
      followerBodyId: 'CAM-FOLLOWER',
      guideJointId: 'CAM-REAL-GUIDE',
      rollerBodyId: 'CAM-ROLLER',
      rollerPartIds: [wheel.id],
      rollerShaftId: 'CAM-FOLLOWER-REAL-PIN',
      rollerJointId: 'CAM-REAL-WHEEL-PIN',
      rollerSpin: 'ideal-no-slip',
      closure: { type: 'gravity', gravityDirectionWorldUnit: [0, -1, 0] },
    },
  ];
  m.requiredFeatures = ['board-shaft', 'slider-crank', 'cam-follower'];
  m.mechanisms.push({
    id: 'actual-cam',
    name: '真实全板件凸轮从动样件',
    bodyIds: m.bodies.map((b) => b.id),
    shaftIds: m.shafts.map((s) => s.id),
    gearIds: [],
    meshIds: [],
    motionJointIds: m.motionJoints.map((j) => j.id),
    driveIds: ['CAM-HAND-DRIVE'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['CAM-FRAME'],
    camIds: ['CAM-ACTUAL-DESIGN'],
    camFollowerIds: ['CAM-TRUE-FOLLOWER-CONSTRAINT'],
  });
  return p;
}
