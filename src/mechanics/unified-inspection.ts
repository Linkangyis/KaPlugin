import type { Project } from '../core/types';
import { mechanismUsesG2 } from './unified-runtime';
import { inspectG2Construction } from './g2-construction';
import { inspectMechanismConstruction } from './inspection';
import { inspectMechanismMotion } from './motion-inspection';
import type { MechanismCheckReport } from './check-tools';

export async function inspectUnifiedMechanism(
  project: Project,
  mechanismId: string,
  stage: 'construction' | 'full-cycle' = 'full-cycle',
  options: { cancelled?: () => boolean; onProgress?: (ratio: number, message: string) => void } = {},
): Promise<MechanismCheckReport> {
  if (mechanismUsesG2(project, mechanismId)) {
    // The original source certificate combines actual support provenance with
    // G2 equations, Part/stock SHA and the independent complete-world proof.
    // Its live freshness capability is never reconstructed from JSON reports.
    return inspectG2Construction(project, mechanismId, options);
  }
  const report: MechanismCheckReport = await inspectMechanismConstruction(project, mechanismId, {
    cancelled: options.cancelled,
    onProgress: (r, m) => options.onProgress?.(stage === 'construction' ? r : 0.45 * r, m),
  });
  if (stage !== 'construction' && report.status === 'passed') {
    report.motion = await inspectMechanismMotion(project, mechanismId, {
      direction: 'both',
      cancelled: options.cancelled,
      onProgress: (r, m) => options.onProgress?.(0.45 + 0.55 * r, m),
    });
    if (report.motion.status !== 'passed' || !report.motion.completeCycleCertified) {
      report.status = report.motion.status === 'failed' ? 'failed' : 'incomplete';
      const pair = report.motion.pairs.find((p) => p.witness);
      report.diagnostics.push({
        severity: 'error',
        code: 'MECHANISM_CYCLE_' + report.motion.status.toUpperCase(),
        message: report.motion.reason || '完整周期材料证明未通过',
        partId: pair?.partIds[0],
        relatedPartId: pair?.partIds[1],
      });
    }
    report.elapsedMs += report.motion.elapsedMs;
  }
  return report;
}
export function hasCompleteMechanismMaterialCertificate(report: MechanismCheckReport): boolean {
  return (
    (report.motion?.status === 'passed' && report.motion.completeCycleCertified === true) ||
    (report.g2?.status === 'passed' && report.g2.completeWorkingRangeCertified === true)
  );
}
