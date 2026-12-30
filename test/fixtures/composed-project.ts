import type { Joint, Part, Project, Vec3 } from '../../src/core/types';
import { worldToLocal, localToWorld } from '../../src/core/geometry';
import { generateBearingFrame, generateLaminatedShaft } from '../../src/mechanics/board-components';
import { generateSpurGear } from '../../src/mechanics/gear-profile';
import { stampGeneratedGear } from '../../src/mechanics/generation-stamp';
import { getShaftWorldFrame } from '../../src/mechanics/inspection';
import { camProject } from './cam-project';
import { rackProject } from './g2-projects';
import { fourBarProject } from './fourbar-project';

/** Rear-face real 20/40 reducer. The small four-bar main hub cannot pass through
 * its close coupler plane; placing these gears in front would be an actual
 * collision. No new cylinder, hidden axle or second persisted Drive is used. */
export async function composedProject(kind: 'cam' | 'rack' | 'four-bar'): Promise<Project> {
  const p = await (kind === 'cam' ? camProject : kind === 'rack' ? rackProject : fourBarProject)();
  const data = p.mechanics!;
  const mechanism = data.mechanisms[0];
  const oldDrive = data.drives[0];
  const target = data.shafts.find((s) => s.id === oldDrive.shaftId)!;
  const world = getShaftWorldFrame(p, target);
  const center: Vec3 = [world.originMm[0] - 60, world.originMm[1], world.originMm[2]];
  const stockId = p.stocks![0].id;
  const materialId = p.materials[0].id;
  const rotor = generateLaminatedShaft(
    { prefix: 'COMPOSED-INPUT', center, stockId, materialId, thicknessMm: 3 },
    { diameterMm: 8, layerCount: 10, collarDiameterMm: 12 },
  );
  const frame = generateBearingFrame(
    { prefix: 'COMPOSED-INPUT-SEAT', center, stockId, materialId, thicknessMm: 3 },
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
  p.parts.push(...rotor.parts, ...frame.parts);
  p.joints.push(...rotor.glueJoints, ...frame.glueJoints);
  const rotorBody = {
    id: 'COMPOSED-INPUT-BODY',
    name: '真实减速输入板轴',
    role: 'rotor' as const,
    partIds: rotor.parts.map((p) => p.id),
    referencePartId: rotor.parts[0].id,
    fixedSourceJointIds: rotor.glueJoints.map((j) => j.id),
  };
  const frameBody = {
    id: 'COMPOSED-INPUT-FRAME',
    name: '真实输入双板孔座',
    role: 'frame' as const,
    partIds: frame.parts.map((p) => p.id),
    referencePartId: frame.parts[0].id,
    fixedSourceJointIds: frame.glueJoints.map((j) => j.id),
  };
  data.bodies.push(rotorBody, frameBody);
  mechanism.bodyIds.push(rotorBody.id, frameBody.id);
  mechanism.frameBodyIds.push(frameBody.id);
  data.shafts.push({
    id: 'COMPOSED-INPUT-SHAFT',
    name: '实际8mm输入',
    bodyId: rotorBody.id,
    axis: {
      originMm: worldToLocal(rotor.parts[0], center),
      axisUnit: [0, 0, 1],
      zeroDirectionUnit: [1, 0, 0],
    },
    journalPartIds: rotor.shaftPartIds,
    collarPartIds: rotor.collarPartIds,
    hubPartIds: [],
    corePartIds: [],
    initialAngleRad: 0,
  });
  mechanism.shaftIds.push('COMPOSED-INPUT-SHAFT');
  data.motionJoints.push({
    id: 'COMPOSED-INPUT-BEARING',
    name: '实际输入孔座/止推',
    type: 'revolute',
    bodyAId: frameBody.id,
    bodyBId: rotorBody.id,
    anchorAmm: worldToLocal(frame.parts[0], center),
    anchorBmm: worldToLocal(rotor.parts[0], center),
    axisAUnit: [0, -1, 0],
    axisBUnit: [0, 0, 1],
    limitsRad: null,
    bearingSeats: frame.supportPartIds.map((supportPartId) => ({
      supportPartId,
      holeIndex: 0,
      journalPartIds: rotor.shaftPartIds.filter((id) => {
        const a = rotor.parts.find((p) => p.id === id)!;
        const b = frame.parts.find((p) => p.id === supportPartId)!;
        return (
          Math.min(a.position[2] + 1.5, b.position[2] + 1.5) -
            Math.max(a.position[2] - 1.5, b.position[2] - 1.5) >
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
  });
  mechanism.motionJointIds.push('COMPOSED-INPUT-BEARING');
  const bond = (a: Part, b: Part, point: Vec3, id: string): Joint => ({
    id,
    name: id,
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: worldToLocal(a, point),
    anchorB: worldToLocal(b, point),
    clearance: 0,
    notes: '真实后面环形胶面',
  });
  for (const [index, shaft, body, theta] of [
    [0, data.shafts.at(-1)!, rotorBody, Math.PI / 20],
    [1, target, data.bodies.find((b) => b.id === target.bodyId)!, 0],
  ] as const) {
    // The rack's existing pinion is already on its rear face at z9; its reducer
    // must use the OTHER true collar at z45, not overlap that pinion/rack plane.
    const front = kind === 'rack';
    const collar = p.parts.find((part) => part.id === shaft.collarPartIds[front ? 1 : 0])!;
    const geometry = generateSpurGear({
      teeth: index ? 40 : 20,
      moduleMm: 2,
      backlashMm: 0.12,
      boreDiameterMm: index && kind === 'rack' ? 12.4 : 8.4,
    });
    const gear: Part = {
      ...collar,
      id: 'COMPOSED-GEAR-PART-' + index,
      code: 'CR' + index,
      name: '真实分层减速齿轮',
      outline: geometry.outline,
      holes: geometry.holes,
      position: [collar.position[0], collar.position[1], collar.position[2] + (front ? 3 : -3)],
      rotation: [0, 0, (theta * 180) / Math.PI],
    };
    const glue = bond(
      collar,
      gear,
      localToWorld(gear, [index && kind === 'rack' ? 8 : 5, 0, front ? -1.5 : 1.5]),
      'COMPOSED-GEAR-FACE-' + index,
    );
    p.parts.push(gear);
    p.joints.push(glue);
    body.partIds.push(gear.id);
    body.fixedSourceJointIds.push(glue.id);
    shaft.hubPartIds.push(gear.id);
    data.gears.push({
      id: 'COMPOSED-GEAR-' + index,
      name: '真实' + (index ? 40 : 20) + '齿',
      type: 'external-spur',
      partId: gear.id,
      shaftId: shaft.id,
      phaseRad: theta - shaft.initialAngleRad,
      parameters: geometry.parameters,
      generation: await stampGeneratedGear(gear, geometry.parameters),
    });
    mechanism.gearIds.push('COMPOSED-GEAR-' + index);
  }
  data.meshes.push({
    id: 'COMPOSED-20-40-MESH',
    name: '实际外齿2比1减速',
    type: 'external',
    gearAId: 'COMPOSED-GEAR-0',
    gearBId: 'COMPOSED-GEAR-1',
    phaseSumRad: Math.PI,
  });
  mechanism.meshIds.push('COMPOSED-20-40-MESH');
  // Replace the previous stand-alone input with the ONE actual upstream input.
  // The shared downstream shaft is not given a second persisted drive.
  data.drives = [
    {
      ...oldDrive,
      id: 'COMPOSED-SINGLE-DRIVE',
      name: '唯一真实上游手摇输入',
      shaftId: 'COMPOSED-INPUT-SHAFT',
      jointId: 'COMPOSED-INPUT-BEARING',
    },
  ];
  mechanism.driveIds = ['COMPOSED-SINGLE-DRIVE'];
  data.requiredFeatures = [...new Set(['external-spur' as const, ...data.requiredFeatures])];
  p.name = '真实20/40减速→' + kind;
  mechanism.name = p.name;
  return p;
}
