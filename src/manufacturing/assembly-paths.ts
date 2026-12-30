import type { Diagnostic, Project, Vec3 } from '../core/types';
import { localToWorld } from '../core/geometry';
import { sweepSolidPair } from './solid-inspection';
import { overlappingItems, spatialTree, type SpatialBox } from '../core/spatial-index';
export interface AssemblyBlocker {
  stepId: string;
  stepName: string;
  movingPartId: string;
  obstaclePartId: string;
  movingCode: string;
  obstacleCode: string;
  firstT: number;
  checkedDistanceMm: number;
}
export interface AssemblyPaths {
  status: 'passed' | 'failed' | 'error' | 'skipped';
  diagnostics: Diagnostic[];
  blockers: AssemblyBlocker[];
  checkedSteps: number;
  checkedPairs: number;
  elapsedMs: number;
  scope: string;
}
export function inspectAssemblyPaths(
  project: Project,
  onProgress: (ratio: number, message: string) => void = () => {},
): AssemblyPaths {
  const started = performance.now();
  const report: AssemblyPaths = {
    status: 'passed',
    diagnostics: [],
    blockers: [],
    checkedSteps: 0,
    checkedPairs: 0,
    elapsedMs: 0,
    scope:
      '同一步按零件列表顺序逐片检查，保持最终姿态，沿步骤方向从模型外部直线装入；自动延长过短动画偏移。真实孔槽保留；不证明未定义的旋转、弯折或曲线路径可行。',
  };
  try {
    if (project.parts.length <= 1 && !project.steps.length) {
      return report;
    }
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const installed = new Set<string>();
    const vertices = new Map(
      project.parts.map((p) => [
        p.id,
        p.outline.flatMap(([x, y]) =>
          [-p.thickness / 2, p.thickness / 2].map((z) => localToWorld(p, [x, y, z])),
        ),
      ]),
    );
    const bounds = new Map<string, SpatialBox>();
    for (const [id, points] of vertices) {
      const box: SpatialBox = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      for (const p of points) {
        for (let i = 0; i < 3; i++) {
          box.min[i] = Math.min(box.min[i], p[i]);
          box.max[i] = Math.max(box.max[i], p[i]);
        }
      }
      bounds.set(id, box);
    }
    const entries = project.parts.map((p) => ({ id: p.id, box: bounds.get(p.id)! }));
    const tree = spatialTree(entries, (e) => e.box);
    if (!project.steps.length) {
      report.diagnostics.push({
        severity: 'error',
        code: 'ASSEMBLY_STEPS_MISSING',
        message: '多片产品没有明确装配顺序，无法验证装入路径。',
      });
      report.status = 'failed';
      return report;
    }
    for (let index = 0; index < project.steps.length; index++) {
      const step = project.steps[index];
      const unique = new Set<string>();
      for (const id of step.partIds) {
        if (!parts.has(id)) {
          report.diagnostics.push({
            severity: 'error',
            code: 'ASSEMBLY_STEP_REFERENCE',
            stepId: step.id,
            message: `步骤“${step.name}”引用不存在的片件 ${id}。`,
          });
        } else if (installed.has(id) || unique.has(id)) {
          report.diagnostics.push({
            severity: 'error',
            code: 'PART_REPEATED_ASSEMBLY',
            stepId: step.id,
            partId: id,
            message: `${parts.get(id)!.code} 重复装入，无法确定真实装配路径。`,
          });
        }
        unique.add(id);
      }
      const moving = [...unique].filter((id) => parts.has(id) && !installed.has(id));
      const length = Math.hypot(...step.direction);
      if (!moving.length) {
        continue;
      }
      if (!(length > 1e-9)) {
        report.diagnostics.push({
          severity: 'error',
          code: 'ASSEMBLY_DIRECTION_MISSING',
          stepId: step.id,
          partId: moving[0],
          message: `步骤“${step.name}”没有有效装入方向，无法验证路径。`,
        });
        report.status = 'failed';
        moving.forEach((id) => installed.add(id));
        continue;
      }
      const direction = step.direction.map((v) => v / length) as Vec3;
      const dot = (v: Vec3) => v[0] * direction[0] + v[1] * direction[1] + v[2] * direction[2];
      let outside = -Infinity;
      let minMoving = Infinity;
      let maxThickness = 1;
      for (const points of vertices.values()) {
        for (const point of points) {
          outside = Math.max(outside, dot(point));
        }
      }
      for (const id of moving) {
        for (const point of vertices.get(id)!) {
          minMoving = Math.min(minMoving, dot(point));
        }
        maxThickness = Math.max(maxThickness, parts.get(id)!.thickness);
      }
      const distance = Math.max(step.distance, outside - minMoving + maxThickness);
      const offset = direction.map((v) => v * distance) as Vec3;
      for (const id of moving) {
        const box = bounds.get(id)!;
        const swept: SpatialBox = {
          min: box.min.map((v, i) => v + Math.min(0, offset[i])) as Vec3,
          max: box.max.map((v, i) => v + Math.max(0, offset[i])) as Vec3,
        };
        report.checkedPairs += installed.size;
        for (const entry of overlappingItems(tree, swept, (e) => e.box, 0.001)) {
          const obstacleId = entry.id;
          if (!installed.has(obstacleId)) {
            continue;
          }
          const a = parts.get(id)!;
          const b = parts.get(obstacleId)!;
          const sweep = sweepSolidPair(a, b, offset);
          if (sweep.intersects) {
            report.blockers.push({
              stepId: step.id,
              stepName: step.name,
              movingPartId: id,
              obstaclePartId: obstacleId,
              movingCode: a.code,
              obstacleCode: b.code,
              firstT: sweep.firstT!,
              checkedDistanceMm: distance,
            });
            report.diagnostics.push({
              severity: 'error',
              code: 'ASSEMBLY_PATH_BLOCKED',
              stepId: step.id,
              partId: id,
              relatedPartId: obstacleId,
              moduleId: a.moduleId ?? undefined,
              message: `步骤“${step.name}”：${a.code} 沿当前方向装入会穿过先装的 ${b.code}。请调整顺序/方向或制作真实让位孔槽。`,
            });
          }
        }
        installed.add(id);
        onProgress(
          installed.size / project.parts.length,
          `验证装配路径 ${installed.size}/${project.parts.length} 片`,
        );
      }
      report.checkedSteps++;
      onProgress(
        installed.size / project.parts.length,
        `验证装配路径 ${index + 1}/${project.steps.length} 步`,
      );
    }
    for (const p of project.parts) {
      if (!installed.has(p.id)) {
        report.diagnostics.push({
          severity: 'error',
          code: 'ASSEMBLY_PATH_PART_UNCHECKED',
          partId: p.id,
          message: `${p.code} 不在可执行装配步骤中，路径未检查。`,
        });
      }
    }
    report.status = report.diagnostics.some((d) => d.severity === 'error') ? 'failed' : 'passed';
  } catch (error) {
    const e = error as { code?: string; message: string };
    report.status = 'error';
    report.diagnostics.push({ severity: 'error', code: e.code || 'ASSEMBLY_PATH_ERROR', message: e.message });
  } finally {
    report.elapsedMs = performance.now() - started;
  }
  return report;
}
