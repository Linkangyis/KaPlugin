import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { localToWorld, partQuaternion } from '../core/geometry';
import type {
  UnifiedMechanismSample as MechanismRuntimeSample,
  UnifiedMechanismRuntime as PreparedMechanismRuntime,
} from '../mechanics/unified-runtime';

function find<T extends { id: string }>(list: readonly T[], id: string, label: string): T {
  const item = list.find((value) => value.id === id);
  if (!item) {
    throw new EditorError('MECHANISM_MEDIA_REFERENCE', `${label}不存在：${id}`);
  }
  return item;
}

/** Default is one complete ideal pose repeat, including all gear phases and labels. */
export function mechanismVideoDefaultDuration(
  project: Pick<Project, 'mechanics'>,
  mechanismId: string,
  sample: Pick<
    MechanismRuntimeSample,
    'fullPoseRepeatInputTurns' | 'shafts' | 'inputWorkingRangeRad' | 'driveCycleInputTurns'
  >,
): number {
  const m = project.mechanics;
  if (!m) {
    throw new EditorError('MECHANISM_MEDIA_REFERENCE', '工程没有机构');
  }
  const mechanism = find(m.mechanisms, mechanismId, '机构');
  if (mechanism.driveIds.length !== 1) {
    throw new EditorError('MECHANISM_VIDEO_PLAN_INVALID', '机构视频需要一个明确输入驱动');
  }
  const drive = find(m.drives, mechanism.driveIds[0], '输入驱动');
  find(sample.shafts, drive.shaftId, '共享运行时输入轴');
  const cycle = sample.fullPoseRepeatInputTurns ?? sample.driveCycleInputTurns;
  if (cycle == null) {
    const range = sample.inputWorkingRangeRad;
    const omega = drive.angularVelocityRadPerSec;
    const bound = range && (omega > 0 ? range[1] : range[0]);
    const duration = bound == null ? NaN : bound / omega;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new EditorError(
        'MECHANISM_VIDEO_DURATION_REQUIRED',
        '有限行程机构没有完整循环；当前驱动方向没有正时间可达行程，请指定有效导出区间',
      );
    }
    return duration;
  }
  const turns = Number(cycle);
  const speed = Math.abs(drive.angularVelocityRadPerSec);
  const duration = (turns * 2 * Math.PI) / speed;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new EditorError(
      'MECHANISM_VIDEO_DURATION_REQUIRED',
      '完整重复周期不能表示或输入轴静止，请明确指定视频endTime',
    );
  }
  return duration;
}

/** Finite travel has a real signed interval about the design pose. A full-range
 * export begins at its first reachable endpoint rather than discarding half. */
export function mechanismVideoDefaultRange(
  project: Pick<Project, 'mechanics'>,
  mechanismId: string,
  sample: Pick<
    MechanismRuntimeSample,
    'fullPoseRepeatInputTurns' | 'shafts' | 'inputWorkingRangeRad' | 'driveCycleInputTurns'
  >,
): [number, number] {
  if (
    sample.fullPoseRepeatInputTurns == null &&
    sample.driveCycleInputTurns == null &&
    sample.inputWorkingRangeRad
  ) {
    const m = project.mechanics!;
    const mechanism = find(m.mechanisms, mechanismId, '机构');
    if (mechanism.driveIds.length !== 1) {
      throw new EditorError('MECHANISM_VIDEO_PLAN_INVALID', '机构视频需要一个明确输入驱动');
    }
    const drive = find(m.drives, mechanism.driveIds[0], '输入驱动');
    find(sample.shafts, drive.shaftId, '共享运行时输入轴');
    const times = sample.inputWorkingRangeRad
      .map((a) => a / drive.angularVelocityRadPerSec)
      .sort((a, b) => a - b) as [number, number];
    if (!times.every(Number.isFinite) || times[0] >= times[1]) {
      throw new EditorError(
        'MECHANISM_VIDEO_DURATION_REQUIRED',
        '实际有限行程或输入速度无效，请明确导出范围',
      );
    }
    return times;
  }
  return [0, mechanismVideoDefaultDuration(project, mechanismId, sample)];
}

export interface MechanismMotionEnvelope {
  bounds: { min: Vec3; max: Vec3 };
  partIds: string[];
  method: 'analytic-conservative-whole-mechanism';
  scope: string;
}
function worldCorners(part: Part): THREE.Vector3[] {
  const q = partQuaternion(part);
  const p = new THREE.Vector3(...part.position);
  return part.outline.flatMap(([x, y]) =>
    [-part.thickness / 2, part.thickness / 2].map((z) =>
      new THREE.Vector3(x, y, z).applyQuaternion(q).add(p),
    ),
  );
}
/** Bounds of a point's COMPLETE rotation about an arbitrary tilted world axis.
 * Coordinate i = centre_i + lambda*axis_i + rho*sqrt(1-axis_i²)*cos(theta+phi).
 * This is an analytic support bound, not endpoint or sampled camera fitting. */
function fullTurnPointBounds(point: THREE.Vector3, center: THREE.Vector3, axis: THREE.Vector3): THREE.Box3 {
  const offset = point.clone().sub(center);
  const lambda = offset.dot(axis);
  const radial = offset.addScaledVector(axis, -lambda).length();
  const min = new THREE.Vector3();
  const max = new THREE.Vector3();
  for (const key of ['x', 'y', 'z'] as const) {
    const middle = center[key] + lambda * axis[key];
    const span = radial * Math.sqrt(Math.max(0, 1 - axis[key] ** 2));
    min[key] = middle - span;
    max[key] = middle + span;
  }
  return new THREE.Box3(min, max);
}

/** Call after an independently prepared runtime has verified its actual source.
 * Conservative whole-cycle framing only; not a collision/support/production test. */
export function mechanismMotionEnvelope(
  project: Project,
  mechanismId: string,
  runtime?: PreparedMechanismRuntime,
): MechanismMotionEnvelope {
  const m = project.mechanics;
  if (!m) {
    throw new EditorError('MECHANISM_MEDIA_REFERENCE', '工程没有机构');
  }
  const mechanism = find(m.mechanisms, mechanismId, '机构');
  const bodies = mechanism.bodyIds.map((id) => find(m.bodies, id, '刚体'));
  if (runtime) {
    if (
      runtime.projectId !== project.id ||
      runtime.sourceRevision !== project.revision ||
      runtime.mechanismId !== mechanismId
    ) {
      throw new EditorError('MECHANISM_MEDIA_ENVELOPE_INCOMPLETE', '取景运行时与导出快照不一致');
    }
    const expected = [...new Set(bodies.flatMap((body) => body.partIds))];
    const descriptors = runtime.describeMotion();
    const ids = new Set(descriptors.map((d) => d.partId));
    if (
      descriptors.length !== expected.length ||
      ids.size !== expected.length ||
      expected.some((id) => !ids.has(id))
    ) {
      throw new EditorError(
        'MECHANISM_MEDIA_ENVELOPE_INCOMPLETE',
        '共享运行时未覆盖全部实际板件，不能省略未知运动件取景',
      );
    }
    const bounds = new THREE.Box3();
    for (const d of descriptors) {
      const { min, max } = d.completeCycleBoundsWorldMm;
      if (![...min, ...max].every(Number.isFinite) || min.some((v, i) => v > max[i])) {
        throw new EditorError('MECHANISM_MEDIA_ENVELOPE_INCOMPLETE', '共享运行时提供了无效完整周期界', {
          partId: d.partId,
        });
      }
      bounds.union(new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));
    }
    if (bounds.isEmpty()) {
      throw new EditorError('MECHANISM_MEDIA_ENVELOPE_INCOMPLETE', '没有实际材料完整运动包络');
    }
    return {
      bounds: { min: bounds.min.toArray() as Vec3, max: bounds.max.toArray() as Vec3 },
      partIds: expected,
      method: 'analytic-conservative-whole-mechanism',
      scope:
        '使用共享运行时对每片真实材料、板厚、倾斜轴和刚性复合组给出的解析完整周期包络，包含机器舍入偏离界；未知运动件或缺项明确未完成。这只用于固定镜头取景，不是受载物理或生产通过。',
    };
  }
  const parents = new Map(bodies.map((body) => [body.id, body.id]));
  const root = (id: string): string => {
    const p = parents.get(id);
    if (!p) {
      throw new EditorError('MECHANISM_MEDIA_REFERENCE', '运动包络遗漏实体刚体', { bodyId: id });
    }
    return p === id ? id : root(p);
  };
  const motion = mechanism.motionJointIds.map((id) => find(m.motionJoints, id, '运动副'));
  for (const joint of motion) {
    if (joint.type === 'fixed') {
      parents.set(root(joint.bodyAId), root(joint.bodyBId));
    }
  }
  const clusters = new Map<string, { bodyIds: string[]; parts: Part[] }>();
  for (const body of bodies) {
    const id = root(body.id);
    const cluster = clusters.get(id) ?? { bodyIds: [], parts: [] };
    cluster.bodyIds.push(body.id);
    cluster.parts.push(...body.partIds.map((id) => find(project.parts, id, '板件')));
    clusters.set(id, cluster);
  }
  const reference = (id: string) => find(project.parts, find(bodies, id, '刚体').referencePartId, '基准板件');
  const shafts = mechanism.shaftIds.map((id) => find(m.shafts, id, '转轴'));
  const axisFor = (shaftId: string) => {
    const shaft = find(shafts, shaftId, '机构轴');
    const ref = reference(shaft.bodyId);
    return {
      center: new THREE.Vector3(...localToWorld(ref, shaft.axis.originMm)),
      axis: new THREE.Vector3(...shaft.axis.axisUnit).applyQuaternion(partQuaternion(ref)).normalize(),
    };
  };
  const linkages = mechanism.sliderCrankIds.map((id) => find(m.sliderCranks, id, '曲柄滑块'));
  const bounds = new THREE.Box3();
  const assigned = new Set<string>();
  const cornerMap = new Map([...clusters].map(([id, cluster]) => [id, cluster.parts.flatMap(worldCorners)]));
  for (const [id, cluster] of clusters) {
    const corners = cornerMap.get(id)!;
    if (cluster.bodyIds.some((body) => mechanism.frameBodyIds.includes(body))) {
      corners.forEach((point) => bounds.expandByPoint(point));
      assigned.add(id);
      continue;
    }
    const shaft = shafts.find((shaft) => root(shaft.bodyId) === id);
    if (shaft) {
      const { center, axis } = axisFor(shaft.id);
      corners.forEach((point) => bounds.union(fullTurnPointBounds(point, center, axis)));
      assigned.add(id);
      continue;
    }
    const slider = linkages.find((link) => root(link.sliderBodyId) === id);
    if (slider) {
      const joint = find(m.motionJoints, slider.sliderGuideJointId, '滑轨副');
      if (joint.type !== 'prismatic') {
        throw new EditorError('MECHANISM_MEDIA_UNSUPPORTED', '滑块包络需要真实滑动副');
      }
      const refA = reference(joint.bodyAId);
      const refB = reference(joint.bodyBId);
      const direction = new THREE.Vector3(...joint.axisAUnit)
        .applyQuaternion(partQuaternion(refA))
        .normalize();
      const a = new THREE.Vector3(...localToWorld(refA, joint.anchorAmm));
      const b = new THREE.Vector3(...localToWorld(refB, joint.anchorBmm));
      const rest = b.sub(a).dot(direction);
      for (const point of corners) {
        for (const end of joint.limitsMm) {
          bounds.expandByPoint(point.clone().addScaledVector(direction, end - rest));
        }
      }
      assigned.add(id);
      continue;
    }
    const rod = linkages.find((link) => root(link.rodBodyId) === id);
    if (rod) {
      const pin = find(m.motionJoints, rod.crankPinJointId, '曲柄销副');
      const endpoint = [pin.bodyAId, pin.bodyBId].find((bodyId) => root(bodyId) === id);
      if (!endpoint) {
        throw new EditorError('MECHANISM_MEDIA_REFERENCE', '连杆包络缺少真实曲柄销锚点');
      }
      const initialPin = new THREE.Vector3(
        ...localToWorld(reference(endpoint), endpoint === pin.bodyAId ? pin.anchorAmm : pin.anchorBmm),
      );
      const radius = corners.reduce((maximum, point) => Math.max(maximum, point.distanceTo(initialPin)), 0);
      const { center, axis } = axisFor(rod.crankShaftId);
      // Every rod material point remains at its true rigid distance from the
      // moving pin. Inflating its exact full-turn pin bounds by that radius is
      // conservative for ANY rod orientation and includes thickness/attached pieces.
      bounds.union(fullTurnPointBounds(initialPin, center, axis).expandByScalar(radius));
      assigned.add(id);
      continue;
    }
  }
  const unknown = [...clusters].filter(([id]) => !assigned.has(id)).flatMap(([, cluster]) => cluster.bodyIds);
  if (unknown.length || bounds.isEmpty()) {
    throw new EditorError(
      'MECHANISM_MEDIA_ENVELOPE_INCOMPLETE',
      '存在没有完整运动包络的真实刚体，不能用稀疏帧或初态镜头冒充完整视频取景',
      { bodyIds: unknown },
    );
  }
  const min = bounds.min.toArray() as Vec3;
  const max = bounds.max.toArray() as Vec3;
  if (![...min, ...max].every(Number.isFinite)) {
    throw new EditorError('MECHANISM_MEDIA_ENVELOPE_INCOMPLETE', '机构运动包络无法表示为有限尺寸');
  }
  return {
    bounds: { min, max },
    partIds: [...new Set(bodies.flatMap((body) => body.partIds))],
    method: 'analytic-conservative-whole-mechanism',
    scope:
      '真实厚度/任意倾斜轴/固定复合刚体：转子采用解析完整圆周包络，滑块采用声明的完整导轨区间，连杆采用真实销点圆周包络加实际材料到销点最大半径。用于固定镜头完整取景，不是接触、物理或生产通过证明。',
  };
}
