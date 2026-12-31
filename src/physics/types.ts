import type { Diagnostic, Joint, Module, Part, PhysicsSettings, Project, Vec3 } from '../core/types';
import type { PhysicsContactQuality } from './contact-quality';
export const DEFAULT_PHYSICS: PhysicsSettings = {
  durationSec: 3,
  displacementThresholdMm: 5,
  dropThresholdMm: 5,
  rotationThresholdDeg: 15,
  groundYmm: 0,
  friction: 0.6,
  densityKgM3: 700,
  mechanismLoadMode: 'duration',
  mechanismDurationSec: 1,
};
export const PHYSICS_STEP_SEC = 1 / 120;
export type PhysicsPart = Pick<
  Part,
  | 'id'
  | 'code'
  | 'name'
  | 'moduleId'
  | 'outline'
  | 'holes'
  | 'thickness'
  | 'position'
  | 'rotation'
  | 'visible'
  | 'locked'
>;
export interface PhysicsInput {
  projectId: string;
  revision: number;
  parts: PhysicsPart[];
  modules: Module[];
  joints: Joint[];
  settings: PhysicsSettings;
}
export interface PartMovement {
  partId: string;
  code: string;
  name: string;
  moduleId: string | null;
  moduleName: string;
  rigidBodyId: string;
  motionKind: 'individual' | 'rigid-assembly';
  maxDisplacementMm: number;
  maxDropMm: number;
  maxRotationDeg: number;
  finalDisplacementMm: number;
  finalPosition: Vec3;
  finalRotationQuaternion: [number, number, number, number];
  firstFailureTimeSec: number | null;
  failed: boolean;
  reasons: string[];
}
export interface ModuleMovement {
  moduleId: string | null;
  moduleName: string;
  partCount: number;
  movedPartIds: string[];
  maxDisplacementMm: number;
  maxDropMm: number;
  maxRotationDeg: number;
  failed: boolean;
}
export interface PhysicsReport {
  engine: 'Rapier 3D';
  engineVersion: string;
  projectId: string;
  revision: number;
  status: 'passed' | 'failed' | 'error';
  passed: boolean;
  settings: PhysicsSettings;
  simulatedSeconds: number;
  stepSeconds: number;
  steps: number;
  bodyCount: number;
  colliderCount: number;
  convexCellCount?: number;
  numerics?: {
    lengthUnit: 'mm';
    integrationStepSeconds: number;
    integrationSteps: number;
    substeps: number;
    contactFrequencyHz: number;
    allowedLinearErrorMm: number;
    predictionDistanceMm?: number;
    solverIterations?: number;
    internalIterations?: number;
    boxCount?: number;
    maxCoreInsetMm?: number;
  };
  contactQuality?: PhysicsContactQuality;
  glueAssumptions?: { jointCount: number; glueOnlyParts: { partId: string; code: string; name: string }[] };
  fixedGlueCount: number;
  mechanicalLockCount?: number;
  contactConnectionCount: number;
  checkedHiddenParts: number;
  checkedLockedParts: number;
  rigidBodyCount: number;
  assemblies: AssemblyMovement[];
  support?: { groundYmm: number; lowestPointYmm: number; initialClearanceMm: number };
  maxDisplacementMm: number;
  maxDropMm: number;
  maxRotationDeg: number;
  parts: PartMovement[];
  modules: ModuleMovement[];
  diagnostics: Diagnostic[];
  elapsedMs: number;
  scope: string;
  error?: {
    code: string;
    message: string;
    stack?: string;
    cleanupMessage?: string;
    context?: PhysicsFailureContext;
  };
  cache?: { hit: boolean; sourceRevision: number; trajectoryReused?: boolean; shared?: boolean };
}
export interface AssemblyMovement {
  id: string;
  partIds: string[];
  partCodes: string[];
  moduleNames: string[];
  maxDisplacementMm: number;
  maxDropMm: number;
  maxRotationDeg: number;
  failed: boolean;
}
export interface PhysicsProgress {
  phase: 'initializing' | 'building' | 'simulating' | 'validating';
  ratio: number;
  message: string;
  colliderCount?: number;
  elapsedMs?: number;
}
export interface PhysicsFailureContext {
  phase: 'building' | 'simulating';
  step: number;
  colliderCount: number;
  elapsedMs: number;
  partId?: string;
  partCode?: string;
}
export function getPhysicsSettings(project: Pick<Project, 'physics'>): PhysicsSettings {
  return { ...DEFAULT_PHYSICS, ...project.physics };
}
export function makePhysicsInput(project: Project, overrides: Partial<PhysicsSettings> = {}): PhysicsInput {
  return {
    projectId: project.id,
    revision: project.revision,
    settings: { ...getPhysicsSettings(project), ...overrides },
    parts: project.parts.map(
      ({ id, code, name, moduleId, outline, holes, thickness, position, rotation, visible, locked }) => ({
        id,
        code,
        name,
        moduleId,
        outline,
        holes,
        thickness,
        position,
        rotation,
        visible,
        locked,
      }),
    ),
    modules: project.modules,
    joints: project.joints,
  };
}
export function validatePhysicsSettings(s: PhysicsSettings) {
  const ranges = {
    durationSec: [0.5, 10],
    displacementThresholdMm: [0.1, 100],
    dropThresholdMm: [0.1, 100],
    rotationThresholdDeg: [1, 180],
    groundYmm: [-100000, 100000],
    friction: [0, 2],
    densityKgM3: [50, 3000],
  };
  for (const key of Object.keys(ranges) as (keyof typeof ranges)[]) {
    const [min, max] = ranges[key];
    if (!Number.isFinite(s[key]) || s[key] < min || s[key] > max) {
      throw Object.assign(new Error(`物理参数 ${key} 须在 ${min}–${max} 范围内`), {
        code: 'INVALID_PHYSICS_SETTINGS',
      });
    }
  }
  if (s.mechanismLoadMode !== undefined && !['duration', 'full-cycle'].includes(s.mechanismLoadMode)) {
    throw Object.assign(new Error('机构受载范围无效'), { code: 'INVALID_PHYSICS_SETTINGS' });
  }
  if (
    s.mechanismDurationSec !== undefined &&
    (!Number.isFinite(s.mechanismDurationSec) || s.mechanismDurationSec <= 0)
  ) {
    throw Object.assign(new Error('机构受载时长须为有限正数'), { code: 'INVALID_PHYSICS_SETTINGS' });
  }
}
export function physicsError(input: PhysicsInput, error: unknown): PhysicsReport {
  const e = (error ?? {}) as {
    code?: string;
    message?: string;
    stack?: string;
    cleanupMessage?: string;
    physicsContext?: PhysicsFailureContext;
  };
  const code = e.code || 'PHYSICS_ENGINE_ERROR';
  const message = e.message || String(error);
  const context = e.physicsContext;
  const location = context
    ? context.phase === 'building'
      ? `建立碰撞体${context.partCode ? `（${context.partCode}）` : ''}`
      : `重力计算第 ${context.step} 步`
    : '';
  return {
    engine: 'Rapier 3D',
    engineVersion: '0.21.0',
    projectId: input.projectId,
    revision: input.revision,
    status: 'error',
    passed: false,
    settings: input.settings,
    simulatedSeconds: 0,
    stepSeconds: PHYSICS_STEP_SEC,
    steps: 0,
    bodyCount: input.parts.length,
    colliderCount: context?.colliderCount ?? 0,
    rigidBodyCount: 0,
    assemblies: [],
    fixedGlueCount: 0,
    contactConnectionCount: 0,
    checkedHiddenParts: input.parts.filter((p) => !p.visible).length,
    checkedLockedParts: input.parts.filter((p) => p.locked).length,
    maxDisplacementMm: 0,
    maxDropMm: 0,
    maxRotationDeg: 0,
    parts: [],
    modules: [],
    diagnostics: [
      { severity: 'error', code, message: `物理模拟未完成${location ? `（${location}）` : ''}：${message}` },
    ],
    elapsedMs: context?.elapsedMs ?? 0,
    scope: '未完成模拟不能视为通过。',
    error: {
      code,
      message,
      ...(e.stack ? { stack: e.stack } : {}),
      ...(e.cleanupMessage ? { cleanupMessage: e.cleanupMessage } : {}),
      ...(context ? { context } : {}),
    },
  };
}
