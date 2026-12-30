import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Diagnostic, Part, Project, Vec3 } from '../core/types';
import { localToWorld, partQuaternion } from '../core/geometry';
import { convexPrisms } from '../physics/colliders';
import { glueGroups } from '../physics/glue-groups';
import { checkFinalPhysicsContacts, type PhysicsContactQuality } from '../physics/contact-quality';
import { getPhysicsSettings, makePhysicsInput, type PartMovement } from '../physics/types';
import { inspectMechanismConstruction } from './inspection';

export interface MechanismFrameSupportReport {
  model: 'unpowered-free-world-frame-support';
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  elapsedMs: number;
  simulatedSeconds: number;
  stepSec: number;
  frameBodyIds: string[];
  dynamicRigidBodyCount: number;
  fixedFrameBodyCount: 0;
  actualMotionJointCount: number;
  actualPartCount: number;
  groundYmm: number;
  initialClearanceMm: number;
  maxFrameDisplacementMm: number;
  maxFrameDropMm: number;
  maxFrameRotationDeg: number;
  maximumAnchorResidualMm: number;
  maximumAxisResidualRad: number;
  maximumGuideLimitViolationMm: number;
  contactQuality: PhysicsContactQuality | null;
  affectedPartIds: string[];
  diagnostics: Diagnostic[];
  scope: string;
}
export interface FrameSupportOptions {
  durationSec?: number;
  signal?: AbortSignal;
  cancelled?: () => boolean;
  onProgress?: (ratio: number, message: string) => void;
  yieldEverySteps?: number;
}
let initialized: Promise<void> | undefined;
type Group = { id: string; parts: Part[]; center: THREE.Vector3; body: RAPIER.RigidBody };
type NativeJoint = {
  record: NonNullable<Project['mechanics']>['motionJoints'][number];
  a: Group;
  b: Group;
  anchorA: THREE.Vector3;
  anchorB: THREE.Vector3;
  axisA: THREE.Vector3 | null;
  axisB: THREE.Vector3 | null;
};
const vector = (p: Vec3) => new THREE.Vector3(...p);
const pauseTask = () => new Promise<void>((r) => setTimeout(r, 0));

/** Every frame remains DYNAMIC. This separately checks gravity and actual ground
 * support with real material and explicit ideal motion joints. It does not
 * drive/freeze gears, replace loaded contact, or claim strength/friction data. */
export async function inspectMechanismFrameSupport(
  project: Project,
  mechanismId: string,
  options: FrameSupportOptions = {},
): Promise<MechanismFrameSupportReport> {
  const start = performance.now();
  const settings = getPhysicsSettings(project);
  const duration = options.durationSec ?? settings.durationSec;
  const dt = 1 / 480;
  const report: MechanismFrameSupportReport = {
    model: 'unpowered-free-world-frame-support',
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    elapsedMs: 0,
    simulatedSeconds: 0,
    stepSec: dt,
    frameBodyIds: [],
    dynamicRigidBodyCount: 0,
    fixedFrameBodyCount: 0,
    actualMotionJointCount: 0,
    actualPartCount: 0,
    groundYmm: settings.groundYmm,
    initialClearanceMm: 0,
    maxFrameDisplacementMm: 0,
    maxFrameDropMm: 0,
    maxFrameRotationDeg: 0,
    maximumAnchorResidualMm: 0,
    maximumAxisResidualRad: 0,
    maximumGuideLimitViolationMm: 0,
    contactQuality: null,
    affectedPartIds: [],
    diagnostics: [],
    scope:
      '机架及全部实际板件自由世界重力支撑检查：只有地面不动；真实胶面合为动态刚体，明确轴孔/止推/导轨建立理想转动/滑动副，保留允许运动自由度。电机关闭，没有强迫齿比或逐轮姿态。此检查不代表运转时的地面摩擦/反力平衡、齿面传力、材料/胶水强度或实物通过。',
  };
  let world: RAPIER.World | undefined;
  const cancelled = () => options.signal?.aborted || options.cancelled?.();
  const fail = (code: string, message: string, partId?: string) => {
    report.diagnostics.push({ severity: 'error', code, message, ...(partId ? { partId } : {}), mechanismId });
    if (partId && !report.affectedPartIds.includes(partId)) {
      report.affectedPartIds.push(partId);
    }
    report.status = 'failed';
  };
  try {
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('支承检查时长必须为正有限秒数');
    }
    if (cancelled()) {
      report.status = 'cancelled';
      return report;
    }
    const construction = await inspectMechanismConstruction(project, mechanismId, {
      cancelled: () => !!cancelled(),
      onProgress: (r, m) => options.onProgress?.(0.2 * r, m),
    });
    if (construction.status !== 'passed') {
      report.diagnostics.push(...construction.diagnostics);
      return report;
    }
    const m = project.mechanics!;
    const mechanism = m.mechanisms.find((item) => item.id === mechanismId)!;
    report.frameBodyIds = [...mechanism.frameBodyIds];
    const bodies = mechanism.bodyIds.map((id) => m.bodies.find((b) => b.id === id)!);
    const ids = new Set(bodies.flatMap((b) => b.partIds));
    const parts = project.parts.filter((p) => ids.has(p.id));
    report.actualPartCount = parts.length;
    const geometry = {
      ...project,
      parts,
      joints: project.joints.filter((j) => ids.has(j.partA) && ids.has(j.partB)),
    };
    const input = makePhysicsInput(geometry);
    const glued = glueGroups(input);
    if (glued.diagnostics.some((d) => d.code === 'PHYSICS_GLUE_NOT_APPLIED')) {
      report.diagnostics.push(...glued.diagnostics);
      return report;
    }
    const bounds = new THREE.Box3();
    for (const p of parts) {
      for (const [x, y] of p.outline) {
        for (const z of [-p.thickness / 2, p.thickness / 2]) {
          bounds.expandByPoint(vector(localToWorld(p, [x, y, z])));
        }
      }
    }
    report.initialClearanceMm = bounds.min.y - settings.groundYmm;
    if (report.initialClearanceMm < -0.02) {
      fail('MECHANISM_SUPPORT_INITIAL_GROUND_INTERSECTION', '机构实际材料初态已穿入声明地面');
      return report;
    }
    if (report.initialClearanceMm > 0.2) {
      fail(
        'MECHANISM_FRAME_INITIAL_FLOATING',
        `整机实际离地 ${report.initialClearanceMm.toFixed(3)} mm，不能把声明机架固定到世界当支承通过`,
      );
      return report;
    }
    initialized ??= RAPIER.init();
    await initialized;
    if (cancelled()) {
      report.status = 'cancelled';
      return report;
    }
    world = new RAPIER.World({ x: 0, y: -9810, z: 0 });
    const ip = world.integrationParameters;
    ip.dt = dt;
    ip.lengthUnit = 1000;
    ip.numSolverIterations = 20;
    ip.numInternalPgsIterations = 4;
    ip.maxCcdSubsteps = 8;
    ip.normalizedAllowedLinearError = 0.00001;
    ip.normalizedPredictionDistance = 0.0002;
    ip.contact_natural_frequency = 240;
    const origin = bounds.getCenter(new THREE.Vector3());
    origin.y = settings.groundYmm;
    const size = bounds.getSize(new THREE.Vector3());
    const ground = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().lockTranslations().lockRotations().setGravityScale(0).setCanSleep(false),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(Math.max(1000, size.x + 1000), 50, Math.max(1000, size.z + 1000))
        .setTranslation(0, -50, 0)
        .setFriction(settings.friction)
        .setRestitution(0),
      ground,
    );
    const groups: Group[] = [];
    const byPart = new Map<string, Group>();
    for (const raw of glued.groups) {
      if (cancelled()) {
        report.status = 'cancelled';
        return report;
      }
      const members = raw.parts.map((p) => parts.find((real) => real.id === p.id)!);
      const box = new THREE.Box3();
      for (const p of members) {
        for (const [x, y] of p.outline) {
          for (const z of [-p.thickness / 2, p.thickness / 2]) {
            box.expandByPoint(vector(localToWorld(p, [x, y, z])));
          }
        }
      }
      const center = box.getCenter(new THREE.Vector3());
      const t = center.clone().sub(origin);
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(t.x, t.y, t.z).setCcdEnabled(true).setCanSleep(false),
      );
      const group = { id: raw.id, parts: members, center, body };
      groups.push(group);
      for (const p of members) {
        const cells = convexPrisms(p, 1).map((vertices) => {
          const desc = RAPIER.ColliderDesc.convexHull(vertices);
          if (!desc) {
            throw new Error(`${p.code} 实际材料不能形成有厚度碰撞单元`);
          }
          return desc.shape;
        });
        const desc =
          cells.length === 1
            ? new RAPIER.ColliderDesc(cells[0])
            : RAPIER.ColliderDesc.compound(
                cells,
                cells.map(() => ({ x: 0, y: 0, z: 0 })),
                cells.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
              );
        const offset = vector(p.position).sub(center);
        world.createCollider(
          desc
            .setTranslation(offset.x, offset.y, offset.z)
            .setRotation(partQuaternion(p))
            .setDensity(settings.densityKgM3 / 1e9)
            .setFriction(settings.friction)
            .setRestitution(0),
          body,
        );
        byPart.set(p.id, group);
      }
      body.recomputeMassPropertiesFromColliders();
      if (!(body.mass() > 0) || !Number.isFinite(body.mass())) {
        throw new Error('真实材料质量无效');
      }
      options.onProgress?.(
        0.2 + (0.2 * groups.length) / glued.groups.length,
        `建立自由世界动态胶接体 ${groups.length}/${glued.groups.length}`,
      );
      await pauseTask();
    }
    report.dynamicRigidBodyCount = groups.length;
    const groupOfBody = (id: string) => {
      const body = bodies.find((b) => b.id === id);
      if (!body) {
        throw new Error('支承检查遗漏真实刚体');
      }
      const mapped = new Set(body.partIds.map((id) => byPart.get(id)));
      if (mapped.size !== 1 || mapped.has(undefined)) {
        throw new Error('声明刚体没有合为同一真实胶接组');
      }
      return [...mapped][0]!;
    };
    const joints: NativeJoint[] = [];
    for (const jointId of mechanism.motionJointIds) {
      const j = m.motionJoints.find((j) => j.id === jointId)!;
      const a = groupOfBody(j.bodyAId);
      const b = groupOfBody(j.bodyBId);
      if (j.type === 'fixed') {
        if (a !== b) {
          throw new Error('明确固定副的胶面没有形成共同实际刚体');
        }
        continue;
      }
      if (a === b) {
        throw new Error('转动或滑动副被胶接锁死');
      }
      const reference = (id: string) =>
        parts.find((p) => p.id === bodies.find((b) => b.id === id)!.referencePartId)!;
      const pa = reference(j.bodyAId);
      const pb = reference(j.bodyBId);
      const anchorA = vector(localToWorld(pa, j.anchorAmm)).sub(a.center);
      const anchorB = vector(localToWorld(pb, j.anchorBmm)).sub(b.center);
      const axisA = vector(j.axisAUnit).applyQuaternion(partQuaternion(pa)).normalize();
      const axisB = vector(j.axisBUnit).applyQuaternion(partQuaternion(pb)).normalize();
      if (axisA.dot(axisB) < 0) {
        axisB.negate();
      }
      const params =
        j.type === 'revolute'
          ? RAPIER.JointData.revoluteWithAxes(anchorA, anchorB, axisA, axisB)
          : RAPIER.JointData.prismatic(anchorA, anchorB, axisA);
      const native = world.createImpulseJoint(params, a.body, b.body, true);
      native.setContactsEnabled(true);
      const limits = j.type === 'prismatic' ? j.limitsMm : j.limitsRad;
      if (limits) {
        const limited = native as RAPIER.UnitImpulseJoint;
        if (typeof limited.setLimits !== 'function') {
          throw new Error('物理引擎没有提供实际运动副限位');
        }
        limited.setLimits(limits[0], limits[1]);
      }
      joints.push({ record: j, a, b, anchorA, anchorB, axisA, axisB });
    }
    report.actualMotionJointCount = joints.length;
    const frameGroups = [...new Set(mechanism.frameBodyIds.map(groupOfBody))];
    const framePoints = frameGroups.map((g) => ({
      group: g,
      points: g.parts.flatMap((p) =>
        p.outline.flatMap(([x, y]) =>
          [-p.thickness / 2, p.thickness / 2].map((z) => vector(localToWorld(p, [x, y, z])).sub(g.center)),
        ),
      ),
    }));
    const posedPoint = (g: Group, p: THREE.Vector3) => {
      const q = g.body.rotation();
      const t = g.body.translation();
      return p
        .clone()
        .applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
        .add(new THREE.Vector3(t.x, t.y, t.z))
        .add(origin);
    };
    const steps = Math.ceil(duration / dt);
    for (let tick = 1; tick <= steps; tick++) {
      if (cancelled()) {
        report.status = 'cancelled';
        return report;
      }
      world.step();
      for (const { group, points } of framePoints) {
        const q = group.body.rotation();
        const norm = Math.hypot(q.x, q.y, q.z, q.w);
        if (!Number.isFinite(norm) || Math.abs(norm - 1) > 0.001) {
          throw new Error('自由机架旋转数值无效');
        }
        report.maxFrameRotationDeg = Math.max(
          report.maxFrameRotationDeg,
          (2 * Math.acos(Math.min(1, Math.abs(q.w) / norm)) * 180) / Math.PI,
        );
        for (const local of points) {
          const initial = local.clone().add(group.center);
          const now = posedPoint(group, local);
          report.maxFrameDisplacementMm = Math.max(report.maxFrameDisplacementMm, initial.distanceTo(now));
          report.maxFrameDropMm = Math.max(report.maxFrameDropMm, initial.y - now.y);
        }
      }
      for (const item of joints) {
        const wa = posedPoint(item.a, item.anchorA);
        const wb = posedPoint(item.b, item.anchorB);
        const qa = item.a.body.rotation();
        const qb = item.b.body.rotation();
        const axisA = item.axisA!.clone().applyQuaternion(new THREE.Quaternion(qa.x, qa.y, qa.z, qa.w));
        const axisB = item.axisB!.clone().applyQuaternion(new THREE.Quaternion(qb.x, qb.y, qb.z, qb.w));
        const delta = wb.sub(wa);
        report.maximumAxisResidualRad = Math.max(
          report.maximumAxisResidualRad,
          Math.asin(Math.min(1, axisA.clone().cross(axisB).length())),
        );
        if (item.record.type === 'prismatic') {
          const coordinate = delta.dot(axisA);
          report.maximumAnchorResidualMm = Math.max(
            report.maximumAnchorResidualMm,
            delta.clone().addScaledVector(axisA, -coordinate).length(),
          );
          report.maximumGuideLimitViolationMm = Math.max(
            report.maximumGuideLimitViolationMm,
            item.record.limitsMm[0] - coordinate,
            coordinate - item.record.limitsMm[1],
          );
        } else {
          report.maximumAnchorResidualMm = Math.max(report.maximumAnchorResidualMm, delta.length());
        }
      }
      report.simulatedSeconds = tick * dt;
      if (tick % (options.yieldEverySteps ?? 24) === 0 || tick === steps) {
        options.onProgress?.(
          0.4 + (0.5 * tick) / steps,
          `自由机架重力支承 ${report.simulatedSeconds.toFixed(2)} / ${duration.toFixed(2)} s`,
        );
        await pauseTask();
      }
    }
    const movements: PartMovement[] = parts.map((p) => {
      const g = byPart.get(p.id)!;
      const q = g.body.rotation();
      const orientation = new THREE.Quaternion(q.x, q.y, q.z, q.w).multiply(partQuaternion(p));
      const position = posedPoint(g, vector(p.position).sub(g.center));
      return {
        partId: p.id,
        code: p.code,
        name: p.name,
        moduleId: p.moduleId,
        moduleName: '支承检查',
        rigidBodyId: g.id,
        motionKind: g.parts.length > 1 ? 'rigid-assembly' : 'individual',
        maxDisplacementMm: 0,
        maxDropMm: 0,
        maxRotationDeg: 0,
        finalDisplacementMm: 0,
        finalPosition: position.toArray() as Vec3,
        finalRotationQuaternion: orientation.toArray() as [number, number, number, number],
        firstFailureTimeSec: null,
        failed: false,
        reasons: [],
      };
    });
    options.onProgress?.(0.92, '复核自由世界末态材料与地面');
    report.contactQuality = checkFinalPhysicsContacts(input, movements);
    report.diagnostics.push(...report.contactQuality.diagnostics);
    if (report.contactQuality.status !== 'passed') {
      report.status = 'incomplete';
      return report;
    }
    if (
      report.maxFrameDisplacementMm > settings.displacementThresholdMm ||
      report.maxFrameDropMm > settings.dropThresholdMm ||
      report.maxFrameRotationDeg > settings.rotationThresholdDeg
    ) {
      fail(
        'MECHANISM_FRAME_UNSTABLE',
        '机架在自由世界重力中整体下落或倾倒，不能视为支承通过',
        frameGroups[0]?.parts[0].id,
      );
    }
    if (
      report.maximumAnchorResidualMm > 0.02 ||
      report.maximumAxisResidualRad > 0.001 ||
      report.maximumGuideLimitViolationMm > 0.02
    ) {
      fail('MECHANISM_SUPPORT_JOINT_RESIDUAL', '自由世界实际运动副未满足声明约束，数值结果不能放行');
    }
    if (report.status !== 'failed') {
      report.status = 'passed';
    }
    if (cancelled()) {
      report.status = 'cancelled';
    }
    options.onProgress?.(1, '自由机架重力支承检查完成');
    if (cancelled()) {
      report.status = 'cancelled';
    }
    return report;
  } catch (error) {
    report.diagnostics.push({
      severity: 'error',
      code: 'MECHANISM_FRAME_SUPPORT_INCOMPLETE',
      message: error instanceof Error ? error.message : String(error),
      mechanismId,
    });
    report.status = 'incomplete';
    return report;
  } finally {
    report.elapsedMs = performance.now() - start;
    try {
      world?.free();
    } catch {
      if (report.status === 'passed') {
        report.status = 'incomplete';
      }
    }
  }
}
