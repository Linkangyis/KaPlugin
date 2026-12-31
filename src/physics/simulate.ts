import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { partQuaternion, localToWorld } from '../core/geometry';
import type { Diagnostic, Vec3 } from '../core/types';
import { assessMovement, movementDiagnostics, type HistorySink } from './movement';
import { sheetCollider } from './sheet-collider';
import { glueGroups } from './glue-groups';
import { checkFinalPhysicsContacts } from './contact-quality';
export { convexPrisms } from './colliders';
import {
  PHYSICS_STEP_SEC,
  validatePhysicsSettings,
  type PhysicsInput,
  type PhysicsPart,
  type PhysicsReport,
  type PartMovement,
  type PhysicsProgress,
  type PhysicsFailureContext,
} from './types';

let initialization: Promise<void> | undefined;
const init = () => (initialization ??= RAPIER.init());
// Millimetre-scale slots need well-conditioned coordinates in the f32 solver.
// Keep kg and seconds unchanged; density is converted from kg/m³ to kg/mm³.
const M = 1;
const METRE = 1000;
const SOLVER_SUBSTEPS = 4;
const CONTACT_FREQUENCY_HZ = 1600;
const ALLOWED_ERROR_MM = 0.001;
// A tilted sheet needs the far support edge to enter the contact manifold early enough.
const PREDICTION_MM = 0.2;
const SOLVER_ITERATIONS = 12;
const INTERNAL_ITERATIONS = 3;
const fail = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { code });
};
function rotatePoint(
  point: Vec3,
  q: { x: number; y: number; z: number; w: number },
  t: { x: number; y: number; z: number },
  out: Vec3 = [0, 0, 0],
): Vec3 {
  const [x, y, z] = point;
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  out[0] = ix * q.w - iw * q.x - iy * q.z + iz * q.y + t.x;
  out[1] = iy * q.w - iw * q.y - iz * q.x + ix * q.z + t.y;
  out[2] = iz * q.w - iw * q.z - ix * q.y + iy * q.x + t.z;
  return out;
}
interface BodyRecord {
  part: PhysicsPart;
  body: RAPIER.RigidBody;
  initialQ: THREE.Quaternion;
  partOffset: Vec3;
  local: Vec3[];
  initial: Vec3[];
  movement: PartMovement;
  peaks?: number[];
}
export async function simulateGravity(
  input: PhysicsInput,
  onProgress: (p: PhysicsProgress) => void = () => {},
  captureHistory?: HistorySink,
): Promise<PhysicsReport> {
  const start = performance.now();
  const s = input.settings;
  validatePhysicsSettings(s);
  if (!input.parts.length) {
    fail('PHYSICS_EMPTY', '工程没有可以模拟的纸片');
  }
  onProgress({ phase: 'initializing', ratio: 0, message: '正在初始化本机物理引擎…' });
  await init();
  const world = new RAPIER.World({ x: 0, y: -9.81 * METRE, z: 0 });
  const records: BodyRecord[] = [];
  const diagnostics: Diagnostic[] = [];
  let colliderCount = 0;
  let convexCellCount = 0;
  let boxCount = 0;
  let maxCoreInsetMm = 0;
  let primaryFailure: Error | undefined;
  let phase: PhysicsFailureContext['phase'] = 'building';
  let activePart: PhysicsPart | undefined;
  let activeStep = 0;
  try {
    const ip = world.integrationParameters;
    ip.dt = PHYSICS_STEP_SEC / SOLVER_SUBSTEPS;
    ip.numSolverIterations = SOLVER_ITERATIONS;
    ip.numInternalPgsIterations = INTERNAL_ITERATIONS;
    ip.maxCcdSubsteps = 8;
    ip.lengthUnit = METRE;
    ip.normalizedAllowedLinearError = ALLOWED_ERROR_MM / METRE;
    ip.normalizedPredictionDistance = PREDICTION_MM / METRE;
    ip.contact_natural_frequency = CONTACT_FREQUENCY_HZ;
    const bounds = new THREE.Box3();
    const partBounds = new Map<string, THREE.Box3>();
    for (const p of input.parts) {
      const box = new THREE.Box3();
      for (const [x, y] of p.outline) {
        for (const z of [-p.thickness / 2, p.thickness / 2]) {
          box.expandByPoint(new THREE.Vector3(...localToWorld(p, [x, y, z])));
        }
      }
      partBounds.set(p.id, box);
      bounds.union(box);
    }
    const size = bounds.getSize(new THREE.Vector3());
    const origin = bounds.getCenter(new THREE.Vector3());
    origin.y = s.groundYmm;
    if (
      !Number.isFinite(size.length()) ||
      size.length() > 100000 ||
      Math.max(Math.abs(bounds.min.y - s.groundYmm), Math.abs(bounds.max.y - s.groundYmm)) > 100000
    ) {
      fail('PHYSICS_SCENE_RANGE', '场景超出当前100米物理检查范围，请核对毫米单位和地面高度');
    }
    const support = {
      groundYmm: s.groundYmm,
      lowestPointYmm: bounds.min.y,
      initialClearanceMm: bounds.min.y - s.groundYmm,
    };
    if (support.initialClearanceMm < -0.2) {
      fail(
        'PHYSICS_GROUND_INTERSECTION',
        `模型初始已穿入地面 ${(-support.initialClearanceMm).toFixed(2)} mm。请调整地面Y（模型最低点 ${bounds.min.y.toFixed(2)} mm）后再检查，不能将地面挤出造成的运动当作结构失稳。`,
      );
    }
    if (support.initialClearanceMm > 0.2) {
      diagnostics.push({
        severity: 'warning',
        code: 'PHYSICS_INITIAL_FLOATING',
        message: `整个模型初始离地 ${support.initialClearanceMm.toFixed(2)} mm，将发生整体下落；这与模块松脱不同。请核对地面Y=${s.groundYmm} mm及实际承托方式。`,
      });
    }
    // A separate zero-DOF support body keeps the ground immovable while using
    // the same fine-contact stiffness. Rapier's fixed-body softness is separate
    // and is not configurable through this JS binding.
    const ground = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().lockTranslations().lockRotations().setGravityScale(0).setCanSleep(false),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(Math.max(METRE, size.x * M + METRE), 50, Math.max(METRE, size.z * M + METRE))
        .setTranslation(0, -50, 0)
        .setFriction(s.friction)
        .setRestitution(0),
      ground,
    );
    const movingBodies: { body: RAPIER.RigidBody; predicting: boolean }[] = [];
    const glued = glueGroups(input);
    const { fixedGlueCount, mechanicalLockCount, contactConnectionCount } = glued;
    diagnostics.push(...glued.diagnostics);
    for (const group of glued.groups) {
      const groupBounds = new THREE.Box3();
      for (const p of group.parts) {
        groupBounds.union(partBounds.get(p.id)!);
      }
      const center = groupBounds.getCenter(new THREE.Vector3());
      const t = { x: (center.x - origin.x) * M, y: (center.y - origin.y) * M, z: (center.z - origin.z) * M };
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(t.x, t.y, t.z)
          .setCcdEnabled(true)
          .setCanSleep(false)
          .setLinearDamping(0.02)
          .setAngularDamping(0.02),
      );
      for (const p of group.parts) {
        activePart = p;
        const q = partQuaternion(p);
        const partOffset: Vec3 = [
          (p.position[0] - center.x) * M,
          (p.position[1] - center.y) * M,
          (p.position[2] - center.z) * M,
        ];
        const offset = { x: partOffset[0], y: partOffset[1], z: partOffset[2] };
        const shape = sheetCollider(p, q, partOffset, s.densityKgM3 / METRE ** 3);
        world.createCollider(shape.desc.setFriction(s.friction).setRestitution(0), body);
        colliderCount++;
        if (shape.box) {
          boxCount++;
        }
        maxCoreInsetMm = Math.max(maxCoreInsetMm, shape.insetMm);
        convexCellCount += shape.cellCount;
        const local = p.outline.flatMap(([x, y]) =>
          [-p.thickness / 2, p.thickness / 2].map((z) => rotatePoint([x * M, y * M, z * M], q, offset)),
        );
        const initial = local.map((point) => [point[0] + t.x, point[1] + t.y, point[2] + t.z] as Vec3);
        const movement: PartMovement = {
          partId: p.id,
          code: p.code,
          name: p.name,
          moduleId: p.moduleId,
          moduleName: input.modules.find((m) => m.id === p.moduleId)?.name || '未分组零件',
          rigidBodyId: group.id,
          motionKind: group.parts.length > 1 ? 'rigid-assembly' : 'individual',
          maxDisplacementMm: 0,
          maxDropMm: 0,
          maxRotationDeg: 0,
          finalDisplacementMm: 0,
          finalPosition: [...p.position],
          finalRotationQuaternion: [q.x, q.y, q.z, q.w],
          firstFailureTimeSec: null,
          failed: false,
          reasons: [],
        };
        records.push({ part: p, body, initialQ: q, partOffset, local, initial, movement });
        onProgress({
          phase: 'building',
          ratio: 0.1 + (0.15 * records.length) / input.parts.length,
          message: `建立物理碰撞体 ${records.length}/${input.parts.length}`,
          colliderCount,
          elapsedMs: performance.now() - start,
        });
      }
      movingBodies.push({ body, predicting: false });
      body.recomputeMassPropertiesFromColliders();
      if (!(body.mass() > 0) || !Number.isFinite(body.mass())) {
        fail('PHYSICS_MASS_ERROR', '刚体质量无效，请核对轮廓和板厚');
      }
    }
    const steps = Math.ceil(s.durationSec / PHYSICS_STEP_SEC);
    // A full history is optional. Exceeding its memory budget disables reuse only,
    // never integration or reporting. Drop every partial row together.
    let retain = !!captureHistory;
    let peakCount = 0;
    phase = 'simulating';
    const point: Vec3 = [0, 0, 0];
    activePart = undefined;
    for (let step = 1; step <= steps; step++) {
      activeStep = step;
      for (let substep = 1; substep <= SOLVER_SUBSTEPS; substep++) {
        // On a fall the board can travel farther than the normal contact
        // prediction band in one integration tick. Predict that distance along
        // the velocity, keeping hard CCD, the same timestep and all contacts.
        const dt = PHYSICS_STEP_SEC / SOLVER_SUBSTEPS;
        const gravityTravel = 9.81 * METRE * dt * dt;
        for (const item of movingBodies) {
          const v = item.body.linvel();
          const travel = dt * Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) + gravityTravel;
          if (travel > PREDICTION_MM) {
            item.body.setSoftCcdPrediction(travel);
            item.predicting = true;
          } else if (item.predicting) {
            item.body.setSoftCcdPrediction(0);
            item.predicting = false;
          }
        }
        world.step();
        for (const r of records) {
          const t = r.body.translation();
          const q = r.body.rotation();
          if (![t.x, t.y, t.z, q.x, q.y, q.z, q.w].every(Number.isFinite)) {
            fail('PHYSICS_NUMERICAL_ERROR', `${r.part.code} 的模拟产生无效数值`);
          }
          // Compare squared lengths; keep the peak over every vertex at every
          // substep without allocating a temporary array for each point.
          let maxSquared = 0;
          let drop = 0;
          for (let i = 0; i < r.local.length; i++) {
            const now = rotatePoint(r.local[i], q, t, point);
            const old = r.initial[i];
            const dx = now[0] - old[0];
            const dy = now[1] - old[1];
            const dz = now[2] - old[2];
            maxSquared = Math.max(maxSquared, dx * dx + dy * dy + dz * dz);
            drop = Math.max(drop, -dy / M);
          }
          const displacement = Math.sqrt(maxSquared) / M;
          const dot = Math.min(1, Math.abs(q.w) / Math.hypot(q.x, q.y, q.z, q.w));
          const angle = (2 * Math.acos(dot) * 180) / Math.PI;
          const m = r.movement;
          if (
            retain &&
            (displacement > m.maxDisplacementMm || drop > m.maxDropMm || angle > m.maxRotationDeg)
          ) {
            if (++peakCount > 262144) {
              retain = false;
              for (const item of records) {
                delete item.peaks;
              }
            } else {
              (r.peaks ??= []).push(
                (step - 1 + substep / SOLVER_SUBSTEPS) * PHYSICS_STEP_SEC,
                displacement,
                drop,
                angle,
              );
            }
          }
          m.maxDisplacementMm = Math.max(m.maxDisplacementMm, displacement);
          m.maxDropMm = Math.max(m.maxDropMm, drop);
          m.maxRotationDeg = Math.max(m.maxRotationDeg, angle);
          m.finalDisplacementMm = displacement;
          if (
            m.firstFailureTimeSec === null &&
            (displacement > s.displacementThresholdMm ||
              drop > s.dropThresholdMm ||
              angle > s.rotationThresholdDeg)
          ) {
            m.firstFailureTimeSec = (step - 1 + substep / SOLVER_SUBSTEPS) * PHYSICS_STEP_SEC;
          }
          if (step === steps && substep === SOLVER_SUBSTEPS) {
            const final = rotatePoint(r.partOffset, q, t);
            const orientation = new THREE.Quaternion(q.x, q.y, q.z, q.w).multiply(r.initialQ).normalize();
            m.finalPosition = [final[0] / M + origin.x, final[1] / M + origin.y, final[2] / M + origin.z];
            m.finalRotationQuaternion = orientation.toArray() as [number, number, number, number];
          }
        }
      }
      if (step % 12 === 0 || step === steps) {
        onProgress({
          phase: 'simulating',
          ratio: 0.25 + (0.7 * step) / steps,
          message: `重力模拟 ${(step * PHYSICS_STEP_SEC).toFixed(1)} / ${s.durationSec.toFixed(1)} 秒`,
          colliderCount,
          elapsedMs: performance.now() - start,
        });
      }
    }
    const unsorted = records.map((r) => r.movement);
    const modules = assessMovement(unsorted, s);
    const parts = unsorted.sort((a, b) => b.maxDisplacementMm - a.maxDisplacementMm);
    onProgress({
      phase: 'validating',
      ratio: 0.95,
      message: '复核模拟末态的实体接触与地面支承…',
      colliderCount,
      elapsedMs: performance.now() - start,
    });
    const contactQuality = checkFinalPhysicsContacts(input, parts);
    const reliable = contactQuality.status === 'passed';
    const mechanicalParts = new Set(
      input.joints.filter((j) => j.type !== 'glue').flatMap((j) => [j.partA, j.partB]),
    );
    const glueParts = new Set(
      glued.groups.filter((g) => g.parts.length > 1).flatMap((g) => g.parts.map((p) => p.id)),
    );
    const glueAssumptions = {
      jointCount: fixedGlueCount,
      glueOnlyParts: input.parts
        .filter((p) => glueParts.has(p.id) && !mechanicalParts.has(p.id))
        .map((p) => ({ partId: p.id, code: p.code, name: p.name })),
    };
    const assemblies = glued.groups
      .filter((g) => g.parts.length > 1)
      .map((g) => {
        const members = parts.filter((p) => p.rigidBodyId === g.id);
        return {
          id: g.id,
          partIds: members.map((p) => p.partId),
          partCodes: members.map((p) => p.code),
          moduleNames: [...new Set(members.map((p) => p.moduleName))],
          maxDisplacementMm: Math.max(...members.map((p) => p.maxDisplacementMm)),
          maxDropMm: Math.max(...members.map((p) => p.maxDropMm)),
          maxRotationDeg: Math.max(...members.map((p) => p.maxRotationDeg)),
          failed: members.some((p) => p.failed),
        };
      });
    if (reliable && retain && captureHistory) {
      captureHistory({
        rows: records.map((r) => ({ id: r.movement.partId, peaks: new Float64Array(r.peaks ?? []) })),
        initialDiagnostics: [...diagnostics],
      });
    }
    const passed = movementDiagnostics(diagnostics, parts, modules, assemblies, contactQuality, s);
    return {
      engine: 'Rapier 3D',
      engineVersion: RAPIER.version(),
      projectId: input.projectId,
      revision: input.revision,
      status: !reliable ? 'error' : passed ? 'passed' : 'failed',
      passed,
      settings: s,
      simulatedSeconds: steps * PHYSICS_STEP_SEC,
      stepSeconds: PHYSICS_STEP_SEC,
      steps,
      bodyCount: parts.length,
      rigidBodyCount: glued.groups.length,
      assemblies,
      support,
      colliderCount,
      convexCellCount,
      contactQuality,
      glueAssumptions,
      numerics: {
        lengthUnit: 'mm',
        integrationStepSeconds: PHYSICS_STEP_SEC / SOLVER_SUBSTEPS,
        integrationSteps: steps * SOLVER_SUBSTEPS,
        substeps: SOLVER_SUBSTEPS,
        contactFrequencyHz: CONTACT_FREQUENCY_HZ,
        allowedLinearErrorMm: ALLOWED_ERROR_MM,
        predictionDistanceMm: PREDICTION_MM,
        solverIterations: SOLVER_ITERATIONS,
        internalIterations: INTERNAL_ITERATIONS,
        boxCount,
        maxCoreInsetMm,
      },
      ...(!reliable
        ? {
            error: {
              code: 'PHYSICS_CONTACT_QUALITY_ERROR',
              message: diagnostics.find((d) => d.code === 'PHYSICS_CONTACT_QUALITY_ERROR')!.message,
            },
          }
        : {}),
      fixedGlueCount,
      mechanicalLockCount,
      contactConnectionCount,
      checkedHiddenParts: input.parts.filter((p) => !p.visible).length,
      checkedLockedParts: input.parts.filter((p) => p.locked).length,
      maxDisplacementMm: Math.max(...parts.map((p) => p.maxDisplacementMm)),
      maxDropMm: Math.max(...parts.map((p) => p.maxDropMm)),
      maxRotationDeg: Math.max(...parts.map((p) => p.maxRotationDeg)),
      parts,
      modules,
      diagnostics,
      elapsedMs: performance.now() - start,
      scope:
        '所有纸片（含隐藏和编辑锁定项）均参与。每片的全部凸形实体单元组成一个带空间索引的复合碰撞体，保留真实孔槽，不填孔或简化实体。只有经真实相对材料表面及无穿模检查的明确胶接构成同一个动态复合刚体，内部无自碰撞，不固定到世界；插接和半插按真实孔槽接触摩擦，名称与备注不固定任何自由度。记录全过程最大世界位移并区分胶接整体运动与单片运动；本重力检查不建立机构转动/滑动副，也不计算紙板弯曲或胶水破坏强度。',
    };
  } catch (error) {
    primaryFailure = error instanceof Error ? error : new Error(String(error));
    Object.assign(primaryFailure, {
      physicsContext: {
        phase,
        step: activeStep,
        colliderCount,
        elapsedMs: performance.now() - start,
        ...(activePart ? { partId: activePart.id, partCode: activePart.code } : {}),
      } satisfies PhysicsFailureContext,
    });
    throw primaryFailure;
  } finally {
    // A WASM trap can leave Rust's borrow flag set. Keep the original failure;
    // the worker owner discards this world/runtime instead of reusing it.
    if (primaryFailure) {
      try {
        world.free();
      } catch (error) {
        Object.assign(primaryFailure, {
          cleanupMessage: error instanceof Error ? error.message : String(error),
        });
      }
    } else {
      world.free();
    }
  }
}
