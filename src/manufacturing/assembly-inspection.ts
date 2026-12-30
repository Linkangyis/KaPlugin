import type { Project, Diagnostic } from '../core/types';
import { inspectSolidIntersections, type SolidInspection } from './solid-inspection';
import { inspectConnections, type ConnectionInspection } from './connection-inspection';
import { inspectAssemblyPaths, type AssemblyPaths } from './assembly-paths';
import {
  inspectMechanismConstruction,
  augmentAssemblyConnectionsWithMechanics,
} from '../mechanics/inspection';
import type { MechanismConstructionReport } from '../mechanics/inspection-types';
import { inspectG2Construction } from '../mechanics/g2-construction';
import { G2_MEMBER_FIELDS } from '../mechanics/g2-model';
export interface AssemblyReport {
  projectId: string;
  revision: number;
  status: 'passed' | 'failed' | 'error';
  passed: boolean;
  solids: SolidInspection | null;
  connections: ConnectionInspection | null;
  paths: AssemblyPaths | null;
  diagnostics: Diagnostic[];
  elapsedMs: number;
  mechanics?: MechanismConstructionReport[];
}
export function assemblyError(project: Pick<Project, 'id' | 'revision'>, error: unknown): AssemblyReport {
  const e = error as { code?: string; message?: string };
  return {
    projectId: project.id,
    revision: project.revision,
    status: 'error',
    passed: false,
    solids: null,
    connections: null,
    paths: null,
    diagnostics: [
      { severity: 'error', code: e.code || 'ASSEMBLY_INSPECTION_ERROR', message: e.message || String(error) },
    ],
    elapsedMs: 0,
  };
}
export function inspectAssembly(
  project: Project,
  onProgress: (ratio: number, message: string) => void = () => {},
  mechanics?: MechanismConstructionReport[],
): AssemblyReport {
  const started = performance.now();
  const report: AssemblyReport = {
    projectId: project.id,
    revision: project.revision,
    status: 'passed',
    passed: true,
    solids: null,
    connections: null,
    paths: null,
    diagnostics: [],
    elapsedMs: 0,
  };
  try {
    if (!project.parts.length) {
      report.status = 'failed';
      report.passed = false;
      report.diagnostics.push({
        severity: 'error',
        code: 'ASSEMBLY_EMPTY',
        message: '工程没有可检查的纸片。',
      });
      return report;
    }
    onProgress(0.05, '检查所有纸片的实体穿插…');
    report.solids = inspectSolidIntersections(project, (ratio, message) =>
      onProgress(0.05 + 0.35 * ratio, message),
    );
    report.diagnostics.push(...report.solids.diagnostics);
    if (report.solids.status === 'error') {
      report.status = 'error';
      report.passed = false;
      return report;
    }
    onProgress(0.4, '核对真实连接、孔槽和完整装配关系…');
    report.connections = inspectConnections(project, (ratio, message) =>
      onProgress(0.4 + 0.25 * ratio, message),
    );
    if (mechanics) {
      report.mechanics = mechanics;
      report.connections = augmentAssemblyConnectionsWithMechanics(project, report.connections, mechanics);
    }
    report.diagnostics.push(...report.connections.diagnostics);
    if (report.diagnostics.some((d) => d.severity === 'error')) {
      report.paths = {
        status: 'skipped',
        diagnostics: [],
        blockers: [],
        checkedSteps: 0,
        checkedPairs: 0,
        elapsedMs: 0,
        scope: '先修复实体穿插和连接问题，再检查装入路径。',
      };
    } else {
      report.paths = inspectAssemblyPaths(project, (ratio, message) =>
        onProgress(0.65 + 0.35 * ratio, message),
      );
      report.diagnostics.push(...report.paths.diagnostics);
    }
    report.status =
      report.paths?.status === 'error'
        ? 'error'
        : report.diagnostics.some((d) => d.severity === 'error')
          ? 'failed'
          : 'passed';
    report.passed = report.status === 'passed';
  } catch (error) {
    const e = error as { code?: string; message: string };
    report.status = 'error';
    report.passed = false;
    report.diagnostics.push({
      severity: 'error',
      code: e.code || 'ASSEMBLY_INSPECTION_ERROR',
      message: e.message,
    });
  } finally {
    report.elapsedMs = performance.now() - started;
  }
  return report;
}

/** The public async path verifies actual material before counting mechanical
 * graph edges. A declared revolute/slider/mesh is never promoted to rigid glue. */
export async function inspectAssemblyWithMechanics(
  project: Project,
  onProgress: (ratio: number, message: string) => void = () => {},
): Promise<AssemblyReport> {
  const records = project.mechanics?.mechanisms ?? [];
  if (!records.length) {
    return inspectAssembly(project, onProgress);
  }
  const started = performance.now();
  const reports: MechanismConstructionReport[] = [];
  for (let i = 0; i < records.length; i++) {
    const options = {
      onProgress: (ratio: number, message: string) =>
        onProgress((0.45 * (i + ratio)) / records.length, message),
    };
    reports.push(
      await (
        G2_MEMBER_FIELDS.some((field) => (records[i][field]?.length ?? 0) > 0)
          ? inspectG2Construction
          : inspectMechanismConstruction
      )(project, records[i].id, options),
    );
  }
  const result = inspectAssembly(
    project,
    (ratio, message) => onProgress(0.45 + 0.55 * ratio, message),
    reports,
  );
  const failures = reports.filter((r) => r.status !== 'passed');
  if (failures.length) {
    result.diagnostics.push(...failures.flatMap((r) => r.diagnostics), {
      severity: 'error',
      code: 'MECHANISM_CONSTRUCTION_UNVERIFIED',
      message: '机构材料与运动副构造没有完整通过，不能用声明关系代替实际装配验证。',
    });
    result.status = 'failed';
    result.passed = false;
  }
  result.elapsedMs = performance.now() - started;
  return result;
}
