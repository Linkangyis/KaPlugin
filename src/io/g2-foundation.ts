import type { Joint, Part, Project, Vec3 } from '../core/types';
import { rectangle, worldToLocal } from '../core/geometry';

/** Add real stock-backed common supports to the two bench-only recipes. The
 * original factories remain useful mathematical fixtures; design samples get
 * every support in their Part/BOM lists and explicit cross-body glue evidence. */
export function addG2CommonFoundation(project: Project, kind: 'internal' | 'rack'): void {
  const data = project.mechanics!;
  const mechanism = data.mechanisms[0];
  const stockId = project.stocks![0].id;
  const materialId = project.materials[0].id;
  const shift = kind === 'internal' ? 4 : 14;
  for (const part of project.parts) {
    part.position[1] -= shift;
  }
  const board = (
    id: string,
    name: string,
    outline: Part['outline'],
    position: Vec3,
    rotation: Vec3 = [0, 0, 0],
  ): Part => ({
    id,
    code: id,
    name,
    outline,
    holes: [],
    thickness: 3,
    position,
    rotation,
    stockId,
    materialId,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '真实公共机架材料；孔槽及运动面不涂胶。',
  });
  const base = board(
    'COMMON-GROUND',
    '公共落地底板',
    kind === 'internal' ? rectangle(-65, -72.5, 130, 145) : rectangle(-80, -57.5, 160, 115),
    kind === 'internal' ? [30, 1.5, 22.5] : [0, 1.5, 22.5],
    [-90, 0, 0],
  );
  const members = [base];
  const bonds: Joint[] = [];
  const cross: Joint[] = [];
  const glue = (a: Part, b: Part, point: Vec3, id: string): Joint => ({
    id,
    name: '真实机架材料胶接',
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: worldToLocal(a, point),
    anchorB: worldToLocal(b, point),
    clearance: 0,
    notes: '按实际相对材料面或板边胶合，固化后核查垂直度。',
  });
  const connect = (bodyId: string, point: Vec3, sources: Joint[], bodyAId = 'COMMON-FRAME') => {
    const body = data.bodies.find((item) => item.id === bodyId)!;
    const ref = project.parts.find((part) => part.id === body.referencePartId)!;
    const referenceA =
      bodyAId === 'COMMON-FRAME'
        ? base
        : project.parts.find(
            (part) => part.id === data.bodies.find((body) => body.id === bodyAId)!.referencePartId,
          )!;
    data.motionJoints.push({
      id: `COMMON-FIXED-${bodyId}`,
      name: '公共机架真实胶接固定',
      type: 'fixed',
      bodyAId,
      bodyBId: bodyId,
      anchorAmm: worldToLocal(referenceA, point),
      anchorBmm: worldToLocal(ref, point),
      sourceJointIds: sources.map((joint) => joint.id),
    });
    cross.push(...sources);
  };
  if (kind === 'internal') {
    for (const bodyId of ['frame0', 'frame1']) {
      const body = data.bodies.find((item) => item.id === bodyId)!;
      const foot = project.parts.find((part) => part.id === body.referencePartId)!;
      const point: Vec3 = [foot.position[0], 3, foot.position[2]];
      const bond = glue(base, foot, point, `COMMON-GLUE-${bodyId}`);
      connect(bodyId, point, [bond]);
    }
  } else {
    const guideBody = data.bodies.find((item) => item.id === 'RACK-FRAME')!;
    const guide = project.parts.find((part) => part.id === guideBody.referencePartId)!;
    const bottom = guide.position[1] + Math.min(...guide.outline.map((point) => point[1]));
    const guideBonds: Joint[] = [];
    const footBody = data.bodies.find((item) => item.id === 'RACK-AXIS-FRAME')!;
    const foot = project.parts.find((part) => part.id === footBody.referencePartId)!;
    for (const x of [-15, 15]) {
      const post = board(
        `COMMON-GUIDE-POST-${x < 0 ? 'L' : 'R'}`,
        '高位导轨实际立柱',
        rectangle(-4, 0, 8, bottom - 6),
        [x, 6, guide.position[2]],
      );
      const bond = glue(foot, post, [x, 6, guide.position[2]], `COMMON-POST-BASE-${x}`);
      members.push(post);
      bonds.push(bond);
      footBody.partIds.push(post.id);
      footBody.fixedSourceJointIds.push(bond.id);
      guideBonds.push(glue(post, guide, [x, bottom, guide.position[2]], `COMMON-POST-GUIDE-${x}`));
    }
    connect(guideBody.id, [-15, bottom, guide.position[2]], guideBonds, footBody.id);
    const point: Vec3 = [foot.position[0], 3, foot.position[2]];
    connect(footBody.id, point, [glue(base, foot, point, 'COMMON-PINION-BASE')]);
  }
  project.parts.push(...members);
  project.joints.push(...bonds, ...cross);
  data.bodies.push({
    id: 'COMMON-FRAME',
    name: '真实公共落地机架',
    role: 'frame',
    partIds: [base.id],
    referencePartId: base.id,
    fixedSourceJointIds: [],
  });
  mechanism.bodyIds.push('COMMON-FRAME');
  mechanism.frameBodyIds = ['COMMON-FRAME'];
  mechanism.motionJointIds = data.motionJoints.map((joint) => joint.id);
}
