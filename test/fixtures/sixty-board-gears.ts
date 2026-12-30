import * as THREE from 'three';
import { createProject } from '../../src/core/defaults';
import type { Joint, Part, Vec3 } from '../../src/core/types';
import { localToWorld, worldToLocal, partQuaternion } from '../../src/core/geometry';
import { DEFAULT_MANUFACTURING } from '../../src/manufacturing/stocks';
import {
  generateBearingFrame,
  generateLaminatedShaft,
  circularCutProfile,
} from '../../src/mechanics/board-components';
import { generateSpurGear } from '../../src/mechanics/gear-profile';
import { stampGeneratedGear } from '../../src/mechanics/generation-stamp';
import { createEmptyMechanics, requiredMechanicsFeatures } from '../../src/mechanics/model';

/** A real 6x10 board gear lattice with 104 explicit mesh edges, 60 actual
 * laminated shafts and ONE shared cuttable two-sided bearing frame. Every
 * material has Part/stock geometry. The frame is explicitly bench-supported;
 * this fixture makes no loaded/friction/free-world manufacturing pass claim. */
export async function createSixtyBoardGearTrain() {
  const project = createProject('60真实全板件齿轮网络性能样件');
  project.materials[0].type = 'wood';
  project.materials[0].name = '全板件木材';
  project.stocks = [
    {
      id: 'perf-wood3',
      name: '3mm实际木板',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        process: 'laser',
        materialThickness: 3,
        minBridge: 1,
        minFeature: 0.2,
        kerf: 0.12,
      },
    },
  ];
  const context = { stockId: 'perf-wood3', materialId: project.materials[0].id, thicknessMm: 3 };
  const frame = generateBearingFrame(
    { ...context, prefix: 'PERF-FRAME', center: [180, 100, 0] },
    {
      shaftDiameterMm: 12,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0.2,
      supportWidthMm: 420,
      supportHeightMm: 260,
      baseWidthMm: 420,
      baseDepthMm: 70,
    },
  );
  const centers = Array.from({ length: 60 }, (_, index): Vec3 => [
    (index % 10) * 40,
    Math.floor(index / 10) * 40,
    0,
  ]);
  for (const supportId of frame.supportPartIds) {
    const support = frame.parts.find((part) => part.id === supportId)!;
    support.holes = centers.map((center) => {
      const local = worldToLocal(support, center);
      return circularCutProfile(6.2, 0.01).map(([x, y]): [number, number] => [x + local[0], y + local[1]]);
    });
    support.notes = '60个真实轴孔，轴线与每片叠轴一一对应；未生成隐藏轴承。';
  }
  project.parts.push(...frame.parts);
  project.joints.push(...frame.glueJoints);
  const data = (project.mechanics = createEmptyMechanics());
  const frameRef = frame.parts[0];
  data.bodies.push({
    id: 'perf-frame',
    name: '共享实际孔板与底座',
    role: 'frame',
    partIds: frame.parts.map((part) => part.id),
    referencePartId: frameRef.id,
    fixedSourceJointIds: frame.glueJoints.map((joint) => joint.id),
  });
  const localDirection = (part: Part, value: Vec3) =>
    new THREE.Vector3(...value).applyQuaternion(partQuaternion(part).invert()).toArray() as Vec3;
  for (const [index, center] of centers.entries()) {
    const prefix = `PERF-${String(index).padStart(2, '0')}`;
    const bodyId = `perf-rotor-${index}`;
    const shaftId = `perf-shaft-${index}`;
    const phase = ((index % 10) + Math.floor(index / 10)) % 2 ? Math.PI / 20 : 0;
    const shaft = generateLaminatedShaft(
      { ...context, prefix, center },
      { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
    );
    const profile = generateSpurGear({ teeth: 20, moduleMm: 2, boreDiameterMm: 12.4, backlashMm: 0.12 });
    const gear: Part = {
      id: `${prefix}-GEAR`,
      code: `G${index + 1}`,
      name: `真实20齿轮 ${index + 1}`,
      outline: profile.outline,
      holes: profile.holes,
      thickness: 3,
      stockId: context.stockId,
      materialId: context.materialId,
      position: [center[0], center[1], 19.5],
      rotation: [0, 0, (phase * 180) / Math.PI],
      moduleId: null,
      visible: true,
      locked: false,
      notes: '真实切割轮廓，由有限输入的理想传动图预览；未声明受载通过。',
    };
    const collar = shaft.parts.find((part) => part.id === shaft.collarPartIds[1])!;
    const glueWorld = localToWorld(gear, [8, 0, -1.5]);
    const glue: Joint = {
      id: `${prefix}-GEAR-GLUE`,
      name: '真实轮毂环面胶接',
      type: 'glue',
      partA: collar.id,
      partB: gear.id,
      anchorA: worldToLocal(collar, glueWorld),
      anchorB: [8, 0, -1.5],
      clearance: 0,
      notes: '胶点位于真实环面材料，不胶合承轴孔。',
    };
    project.parts.push(...shaft.parts, gear);
    project.joints.push(...shaft.glueJoints, glue);
    data.bodies.push({
      id: bodyId,
      name: `全板件转子 ${index + 1}`,
      role: 'rotor',
      partIds: [...shaft.parts.map((part) => part.id), gear.id],
      referencePartId: shaft.parts[0].id,
      fixedSourceJointIds: [...shaft.glueJoints.map((joint) => joint.id), glue.id],
    });
    data.shafts.push({
      id: shaftId,
      name: `叠片轴 ${index + 1}`,
      bodyId,
      axis: {
        originMm: worldToLocal(shaft.parts[0], center),
        axisUnit: [0, 0, 1],
        zeroDirectionUnit: [1, 0, 0],
      },
      journalPartIds: shaft.shaftPartIds,
      corePartIds: [],
      hubPartIds: [gear.id],
      collarPartIds: shaft.collarPartIds,
      initialAngleRad: 0,
    });
    data.gears.push({
      id: `perf-gear-${index}`,
      name: gear.name,
      type: 'external-spur',
      partId: gear.id,
      shaftId,
      phaseRad: phase,
      parameters: profile.parameters,
      generation: await stampGeneratedGear(gear, profile.parameters),
    });
    data.motionJoints.push({
      id: `perf-bearing-${index}`,
      name: `实际孔座/挡圈副 ${index + 1}`,
      type: 'revolute',
      bodyAId: 'perf-frame',
      bodyBId: bodyId,
      anchorAmm: worldToLocal(frameRef, center),
      anchorBmm: worldToLocal(shaft.parts[0], center),
      axisAUnit: localDirection(frameRef, [0, 0, 1]),
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: frame.supportPartIds.map((supportPartId) => {
        const support = frame.parts.find((part) => part.id === supportPartId)!;
        return {
          supportPartId,
          holeIndex: index,
          journalPartIds: shaft.shaftPartIds.filter((id) => {
            const journal = shaft.parts.find((part) => part.id === id)!;
            return (
              Math.min(
                journal.position[2] + journal.thickness / 2,
                support.position[2] + support.thickness / 2,
              ) >
              Math.max(
                journal.position[2] - journal.thickness / 2,
                support.position[2] - support.thickness / 2,
              )
            );
          }),
          radialClearanceMm: 0.2,
        };
      }),
      // A positive-side collar blocks NEGATIVE shaft movement, and vice versa.
      axialStops: shaft.collarPartIds.map((movingPartId, side) => ({
        movingPartId,
        supportPartId: frame.supportPartIds[side],
        direction: side ? 'negative' : 'positive',
        allowanceMm: 0.2,
      })),
    });
  }
  for (let index = 0; index < 60; index++) {
    for (const other of [index % 10 < 9 ? index + 1 : null, index < 50 ? index + 10 : null]) {
      if (other !== null) {
        const a = data.gears[index];
        const b = data.gears[other];
        data.meshes.push({
          id: `perf-mesh-${index}-${other}`,
          name: '真实相邻节圆啮合',
          type: 'external',
          gearAId: a.id,
          gearBId: b.id,
          phaseSumRad: 20 * (a.phaseRad + b.phaseRad),
        });
      }
    }
  }
  data.drives.push({
    id: 'perf-drive',
    name: '唯一有限手摇输入',
    type: 'revolute-velocity',
    shaftId: 'perf-shaft-0',
    jointId: 'perf-bearing-0',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  data.mechanisms.push({
    id: 'perf-sixty',
    name: '60轴真实传动网络',
    bodyIds: data.bodies.map((body) => body.id),
    shaftIds: data.shafts.map((shaft) => shaft.id),
    gearIds: data.gears.map((gear) => gear.id),
    meshIds: data.meshes.map((mesh) => mesh.id),
    motionJointIds: data.motionJoints.map((joint) => joint.id),
    driveIds: ['perf-drive'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['perf-frame'],
  });
  data.requiredFeatures = requiredMechanicsFeatures(data);
  return {
    project,
    mechanismId: 'perf-sixty',
    scope: '真实全板件与明确理想传动网络的渲染性能，不代表受载、自由世界支撑或生产验收。',
  };
}
