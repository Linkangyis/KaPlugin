import * as THREE from 'three';
import polygonClipping from 'polygon-clipping';
import { EditorError, type Joint, type Part, type Project, type Vec2, type Vec3 } from '../core/types';
import {
  booleanProfile,
  jointCheck,
  localToWorld,
  normalizeProfile,
  partArea,
  partQuaternion,
  signedArea,
  worldToLocal,
} from '../core/geometry';
import { partEdges } from '../core/part-edges';
import { getPartManufacturing } from './stocks';
import { assertValidProject } from '../core/validation';

/** A straight-edge, orthogonal tab/closed-slot connector. Angles are degrees in A's local XY plane. */
export interface ConnectorArgs {
  partA: string;
  partB: string;
  name?: string;
  edgeCenter: Vec2;
  width: number;
  depth: number;
  angle: number;
  /** Total clearance: slot long dimension = tab width + clearance; short dimension = A thickness + clearance. */
  clearance: number;
}
export interface ConnectorSummary {
  kind: 'orthogonal-tab-slot';
  partA: string;
  partB: string;
  sourceRevision: number;
  tab: { polygon: Vec2[]; width: number; depth: number; direction: Vec2; areaAdded: number };
  slot: { polygon: Vec2[]; width: number; thicknessWidth: number; areaRemoved: number; center: Vec2 };
  anchorA: Vec3;
  anchorB: Vec3;
  childThickness: number;
  hostThickness: number;
  clearance: number;
  clearancePerSide: number;
  contactSurfaceOffset: number;
  contactDeviation: number;
  edgeSnapDistance: number;
  protrusionBeyondHost: number;
  transformsChanged: false;
  check: ReturnType<typeof jointCheck>;
}
export interface ConnectorPlan {
  projectId: string;
  expectedRevision: number;
  commands: Array<{ name: string; args: Record<string, any> }>;
  summary: ConnectorSummary;
}

const LENGTH_TOL = 1e-6;
const ANGLE_TOL_RADIANS = 1e-6;
function fail(code: string, message: string, details?: unknown): never {
  throw new EditorError(code, message, details);
}
const near = (value: number, target: number, tolerance = LENGTH_TOL) => Math.abs(value - target) <= tolerance;
const snapUnit = (value: number) =>
  Math.abs(value) < 1e-14 ? 0 : Math.abs(value - 1) < 1e-14 ? 1 : Math.abs(value + 1) < 1e-14 ? -1 : value;
const vectorInWorld = (part: Part, v: Vec3) => new THREE.Vector3(...v).applyQuaternion(partQuaternion(part));
const areaOfClipped = (multi: polygonClipping.MultiPolygon) =>
  multi.reduce(
    (sum, rings) =>
      sum +
      Math.abs(signedArea(rings[0] as Vec2[])) -
      rings.slice(1).reduce((n, ring) => n + Math.abs(signedArea(ring as Vec2[])), 0),
    0,
  );

function requiredPart(project: Project, id: string): Part {
  const part = project.parts.find((p) => p.id === id);
  if (!part) {
    return fail('NOT_FOUND', `连接零件不存在：${id}`);
  }
  if (part.locked) {
    return fail('LOCKED', `零件已锁定：${part.name}`, { partId: part.id });
  }
  return part;
}

/**
 * Validates both final profiles and a matching joint before returning any commands.
 * The input project is never mutated. Submit the returned commands in exactly one kap_batch.
 * Each child command carries the source revision, so stale plans cannot silently overwrite geometry.
 * No automatic part movement, arbitrary constraint solver, kerf compensation, or structural-strength claim.
 */
export function createConnectorCommands(project: Project, args: ConnectorArgs): ConnectorPlan {
  return planConnector(project, args, true);
}

/** The transaction validates its entire draft once, immediately before committing. */
export function planOnDraft(project: Project, input: Record<string, any>, validateAll = false) {
  const a = requiredPart(project, input.partA);
  const b = requiredPart(project, input.partB);
  if (
    (input.edgeCenter === undefined) === (input.edgeIndex === undefined) ||
    (input.offset !== undefined && input.edgeIndex === undefined)
  ) {
    throw new EditorError(
      'INVALID_ARGUMENT',
      'edgeCenter 和 edgeIndex 必须二选一。offset 只用于 edgeIndex。',
    );
  }
  let edgeCenter: Vec2 = input.edgeCenter;
  let angle: number = input.angle;
  if (input.edgeIndex !== undefined || input.angle === undefined) {
    const edges = partEdges(a);
    const candidates =
      input.edgeIndex === undefined
        ? edges.filter((edge) => {
            const dx = edgeCenter[0] - edge.start[0];
            const dy = edgeCenter[1] - edge.start[1];
            const [nx, ny] = edge.direction;
            const along = dy * nx - dx * ny;
            return (
              Math.abs(dx * nx + dy * ny) <= LENGTH_TOL &&
              along >= input.width / 2 - LENGTH_TOL &&
              along <= edge.length - input.width / 2 + LENGTH_TOL
            );
          })
        : edges.filter((e) => e.edgeIndex === input.edgeIndex);
    if (candidates.length !== 1) {
      throw new EditorError(
        'CONNECTOR_EDGE',
        '没有唯一可用直边，请用 kap_scene_query 的 includeEdges 查询边序号或指定插舌中心。',
        {
          partId: a.id,
          edgeIndex: input.edgeIndex,
          edgeCount: edges.length,
          candidates: candidates.map((e) => e.edgeIndex),
        },
      );
    }
    const edge = candidates[0];
    if (input.edgeIndex !== undefined) {
      const offset = input.offset ?? edge.length / 2;
      if (offset < input.width / 2 - LENGTH_TOL || offset > edge.length - input.width / 2 + LENGTH_TOL) {
        throw new EditorError('CONNECTOR_EDGE', '插舌超出所选边。缩小宽度或调整从起点量起的偏移。', {
          partId: a.id,
          edgeIndex: edge.edgeIndex,
          length: edge.length,
          offset,
          width: input.width,
        });
      }
      edgeCenter = [edge.start[0] - edge.direction[1] * offset, edge.start[1] + edge.direction[0] * offset];
      if (
        input.angle !== undefined &&
        Math.cos(((input.angle - edge.angle) * Math.PI) / 180) < Math.cos(ANGLE_TOL_RADIANS)
      ) {
        throw new EditorError('CONNECTOR_EDGE', '角度与所选边的外法线不一致', {
          expectedAngle: edge.angle,
          edgeIndex: edge.edgeIndex,
        });
      }
    }
    angle = input.angle ?? edge.angle;
  }
  const proposal = planConnector(
    project,
    {
      partA: a.id,
      partB: b.id,
      name: input.name,
      edgeCenter,
      width: input.width,
      depth: input.depth,
      angle,
      clearance: input.clearance ?? getPartManufacturing(project, b).fitClearance,
    },
    validateAll,
  );
  return { ...proposal, edgeCenter, angle };
}
function planConnector(project: Project, args: ConnectorArgs, validateAll: boolean): ConnectorPlan {
  if (
    !args ||
    typeof args.partA !== 'string' ||
    typeof args.partB !== 'string' ||
    args.partA === args.partB
  ) {
    return fail('INVALID_ARGUMENT', '插接必须指定两个不同的零件');
  }
  if (
    !Array.isArray(args.edgeCenter) ||
    args.edgeCenter.length !== 2 ||
    !args.edgeCenter.every(Number.isFinite)
  ) {
    return fail('INVALID_ARGUMENT', '边缘中心必须是两个有限毫米坐标');
  }
  for (const field of ['width', 'depth'] as const) {
    if (!Number.isFinite(args[field]) || args[field] <= LENGTH_TOL) {
      return fail('INVALID_ARGUMENT', `${field} 必须大于 ${LENGTH_TOL} mm`);
    }
  }
  if (!Number.isFinite(args.angle) || !Number.isFinite(args.clearance) || args.clearance < 0) {
    return fail('INVALID_ARGUMENT', '角度必须为有限数值，间隙不能为负');
  }
  if (args.name !== undefined && (typeof args.name !== 'string' || !args.name.trim())) {
    return fail('INVALID_ARGUMENT', '连接名称不能为空');
  }
  const a = requiredPart(project, args.partA);
  const b = requiredPart(project, args.partB);
  const profileA = normalizeProfile(a);
  const profileB = normalizeProfile(b);
  if (![a.thickness, b.thickness].every((t) => Number.isFinite(t) && t > LENGTH_TOL)) {
    return fail('INVALID_GEOMETRY', '两片板的厚度必须大于零');
  }

  const radians = THREE.MathUtils.degToRad(args.angle);
  const requestedDirection = new THREE.Vector2(
    snapUnit(Math.cos(radians)),
    snapUnit(Math.sin(radians)),
  ).normalize();
  const na = vectorInWorld(a, [0, 0, 1]);
  const nb = vectorInWorld(b, [0, 0, 1]);
  const planeDot = Math.abs(na.dot(nb));
  if (planeDot > Math.sin(ANGLE_TOL_RADIANS)) {
    return fail('CONNECTOR_ALIGNMENT', '插接只支持两片板正交；请先调整板面方向', {
      planeAngleDegrees: THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(planeDot, 0, 1))),
      toleranceDegrees: THREE.MathUtils.radToDeg(ANGLE_TOL_RADIANS),
    });
  }
  const requestedWorld = vectorInWorld(a, [requestedDirection.x, requestedDirection.y, 0]);
  if (Math.abs(requestedWorld.dot(nb)) < Math.cos(ANGLE_TOL_RADIANS)) {
    return fail('CONNECTOR_ALIGNMENT', '插舌方向必须沿承接板法向；当前方向会斜切或掠过板面');
  }

  // Require the entire tab base on one straight boundary segment, not a hole or an arbitrary interior point.
  let attachment: { edgeCenter: Vec2; direction: Vec2; edgeIndex: number; snapDistance: number } | undefined;
  for (let i = 0; i < profileA.outline.length; i++) {
    const p = profileA.outline[i];
    const q = profileA.outline[(i + 1) % profileA.outline.length];
    const edge = new THREE.Vector2(q[0] - p[0], q[1] - p[1]);
    const length = edge.length();
    const tangent = edge.clone().divideScalar(length);
    const outward = new THREE.Vector2(tangent.y, -tangent.x);
    const fromStart = new THREE.Vector2(args.edgeCenter[0] - p[0], args.edgeCenter[1] - p[1]);
    const along = fromStart.dot(tangent);
    const off = fromStart.dot(outward);
    if (
      Math.abs(off) > LENGTH_TOL ||
      along - args.width / 2 < -LENGTH_TOL ||
      along + args.width / 2 > length + LENGTH_TOL
    ) {
      continue;
    }
    if (requestedDirection.dot(outward) < Math.cos(ANGLE_TOL_RADIANS)) {
      continue;
    }
    attachment = {
      edgeCenter: [p[0] + tangent.x * along, p[1] + tangent.y * along],
      direction: [snapUnit(outward.x), snapUnit(outward.y)],
      edgeIndex: i,
      snapDistance: Math.abs(off),
    };
    break;
  }
  if (!attachment) {
    return fail(
      'CONNECTOR_EDGE',
      '插舌底边必须完整落在一段直外边缘上，方向须垂直向外；请检查边缘中心、宽度和角度',
      { edgeCenter: args.edgeCenter, width: args.width, angle: args.angle },
    );
  }
  const [dx, dy] = attachment.direction;
  const across: Vec2 = [-dy, dx];
  const edgeCenter = attachment.edgeCenter;
  const insertion = vectorInWorld(a, [dx, dy, 0]);
  const hostDirectionSign = Math.sign(insertion.dot(nb));
  const edgeWorld = localToWorld(a, [...edgeCenter, 0]);
  const edgeHost = worldToLocal(b, edgeWorld);
  const expectedContact = (-hostDirectionSign * b.thickness) / 2;
  const contactDeviation = edgeHost[2] - expectedContact;
  if (!near(contactDeviation, 0)) {
    return fail('CONNECTOR_CONTACT', '插舌根部不在承接板接触面上，请先移动零件后再创建连接', {
      partA: a.id,
      partB: b.id,
      actualHostLocalZ: edgeHost[2],
      requiredHostLocalZ: expectedContact,
      deviationMm: contactDeviation,
      requiredWorldTranslation: nb.clone().multiplyScalar(-contactDeviation).toArray(),
    });
  }
  if (args.depth < b.thickness - LENGTH_TOL) {
    return fail('CONNECTOR_DEPTH', '插舌深度不足以贯穿承接板', {
      depth: args.depth,
      requiredMinimum: b.thickness,
      missingDepth: b.thickness - args.depth,
    });
  }

  const tabCenter: Vec2 = [edgeCenter[0] + (dx * args.depth) / 2, edgeCenter[1] + (dy * args.depth) / 2];
  const at = (length: number, widthSign: number): Vec2 => [
    edgeCenter[0] + dx * length + ((across[0] * args.width) / 2) * widthSign,
    edgeCenter[1] + dy * length + ((across[1] * args.width) / 2) * widthSign,
  ];
  const tabPolygon = normalizeProfile({
    outline: [at(0, -1), at(0, 1), at(args.depth, 1), at(args.depth, -1)],
    holes: [],
  }).outline;
  const areaTolerance = Math.max(1e-7, args.width * args.depth * 1e-8);
  const overlapWithOriginalFootprint = areaOfClipped(
    polygonClipping.intersection([profileA.outline], [tabPolygon]),
  );
  if (overlapWithOriginalFootprint > areaTolerance) {
    return fail('CONNECTOR_CONFLICT', '插舌延伸与原零件轮廓或孔洞区域冲突', {
      overlapArea: overlapWithOriginalFootprint,
    });
  }
  let updatedA: ReturnType<typeof booleanProfile>;
  try {
    updatedA = booleanProfile(profileA, tabPolygon, 'union');
  } catch (error) {
    return fail('CONNECTOR_CONFLICT', '插舌无法与零件形成连续有效轮廓', { cause: (error as Error).message });
  }
  const areaAdded = partArea(updatedA) - partArea(profileA);
  if (
    !near(areaAdded, args.width * args.depth, areaTolerance) ||
    updatedA.holes.length !== profileA.holes.length
  ) {
    return fail('CONNECTOR_CONFLICT', '插舌碰到其他边界，改变了已有孔洞或未完整伸出原轮廓');
  }

  const anchorA: Vec3 = [...tabCenter, 0];
  const anchorB = worldToLocal(b, localToWorld(a, anchorA));
  const slotWidth = args.width + args.clearance;
  const slotThickness = a.thickness + args.clearance;
  // Transform the physical tab width and sheet-thickness axes, not a world-aligned bounding box.
  const slotPolygon = normalizeProfile({
    outline: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([widthSign, thicknessSign]) => {
      const childPoint: Vec3 = [
        tabCenter[0] + ((across[0] * slotWidth) / 2) * widthSign,
        tabCenter[1] + ((across[1] * slotWidth) / 2) * widthSign,
        (slotThickness / 2) * thicknessSign,
      ];
      const inHost = worldToLocal(b, localToWorld(a, childPoint));
      return [inHost[0], inHost[1]] as Vec2;
    }),
    holes: [],
  }).outline;
  // A production connector creates a new closed hole. Touching/crossing an edge or existing hole is ambiguous and rejected.
  try {
    normalizeProfile({ outline: profileB.outline, holes: [...profileB.holes, slotPolygon] });
  } catch (error) {
    return fail('CONNECTOR_SLOT_CONFLICT', '槽口越过边缘，或与已有孔洞重叠、相接；请调整插接位置', {
      cause: (error as Error).message,
      slot: slotPolygon,
    });
  }
  const updatedB = booleanProfile(profileB, slotPolygon, 'difference');
  const areaRemoved = partArea(profileB) - partArea(updatedB);
  const slotAreaTolerance = Math.max(1e-7, slotWidth * slotThickness * 1e-8);
  if (
    updatedB.holes.length !== profileB.holes.length + 1 ||
    !near(areaRemoved, slotWidth * slotThickness, slotAreaTolerance)
  ) {
    return fail('CONNECTOR_SLOT_CONFLICT', '槽口未形成独立完整的贯穿孔');
  }

  const jointArgs = {
    name: args.name ?? `${a.code} → ${b.code} 插接`,
    type: 'tab-slot' as const,
    partA: a.id,
    partB: b.id,
    anchorA,
    anchorB,
    clearance: args.clearance,
    notes: '沿直边创建的正交插舌/闭槽；间隙为总间隙，生产前请试插校准。',
    tab: { width: args.width, depth: args.depth, direction: attachment.direction },
  };
  // Share untouched parts and artwork. A new connector has no projection link.
  const occupied = new Set([
    project.id,
    ...[
      project.parts,
      project.modules,
      project.joints,
      project.materials,
      project.assets,
      project.steps,
      project.cameras,
      project.folders ?? [],
      project.projections ?? [],
      project.stocks ?? [],
    ]
      .flat()
      .map((item) => item.id),
  ]);
  let previewId = 'joint_connector_preview';
  while (occupied.has(previewId)) {
    previewId += '_';
  }
  const previewJoint: Joint = { id: previewId, ...jointArgs };
  const preview = {
    ...project,
    parts: project.parts.map((p) => (p === a ? { ...p, ...updatedA } : p === b ? { ...p, ...updatedB } : p)),
    joints: [...project.joints, previewJoint],
  };
  if (validateAll) {
    assertValidProject(preview);
  }
  const check = jointCheck(preview, previewJoint);
  if (!check.aligned) {
    return fail('CONNECTOR_ALIGNMENT', '计算后的插接未通过完整截面检查，未生成修改命令', check);
  }
  const base = { projectId: project.id, expectedRevision: project.revision };
  return {
    projectId: project.id,
    expectedRevision: project.revision,
    commands: [
      {
        name: 'kap_profile_set',
        args: { ...base, partId: a.id, outline: updatedA.outline, holes: updatedA.holes },
      },
      {
        name: 'kap_profile_set',
        args: { ...base, partId: b.id, outline: updatedB.outline, holes: updatedB.holes },
      },
      { name: 'kap_joint_create', args: { ...base, ...jointArgs } },
    ],
    summary: {
      kind: 'orthogonal-tab-slot',
      partA: a.id,
      partB: b.id,
      sourceRevision: project.revision,
      tab: {
        polygon: tabPolygon,
        width: args.width,
        depth: args.depth,
        direction: attachment.direction,
        areaAdded,
      },
      slot: {
        polygon: slotPolygon,
        width: slotWidth,
        thicknessWidth: slotThickness,
        areaRemoved,
        center: [anchorB[0], anchorB[1]],
      },
      anchorA,
      anchorB,
      childThickness: a.thickness,
      hostThickness: b.thickness,
      clearance: args.clearance,
      clearancePerSide: args.clearance / 2,
      contactSurfaceOffset: expectedContact,
      contactDeviation,
      edgeSnapDistance: attachment.snapDistance,
      protrusionBeyondHost: Math.max(0, args.depth - b.thickness),
      transformsChanged: false,
      check,
    },
  };
}
