import { EditorError, type Project, type Diagnostic } from '../core/types';
import { getPartManufacturing } from '../manufacturing/stocks';
import { G2_COLLECTIONS, G2_MEMBER_FIELDS } from './g2-model';
import { geometryDigest, recipeDigest } from './generation-stamp';
import { g2CurrentSourceSignature, prepareIsolatedG2Runtime } from './g2-runtime';
import { inspectG2Mechanism, type G2ProjectInspection } from './g2-inspection';
import type {
  MechanismConstructionOptions,
  MechanismConstructionReport,
  MechanismConstructionEvidence,
  VerifiedMechanicsConnectionEdge,
} from './inspection-types';
import {
  composedCurrentSourceSignature,
  mechanismIsComposed,
  prepareIsolatedComposedRuntime,
  inspectComposedMechanism,
} from './composed-runtime';
import { logDiagnostic } from '../diagnostics/client-log';

export interface G2PartSource {
  partId: string;
  bodyId: string;
  stockId: string | null;
  geometryDigest: string;
  designPoseDigest: string;
  stockManufacturingDigest: string;
}
export interface G2ConstructionReport extends MechanismConstructionReport {
  g2CertificateVersion: 1;
  sourceDigest: string;
  partSources: G2PartSource[];
  connectionEdges: VerifiedMechanicsConnectionEdge[];
  g2?: G2ProjectInspection;
}
type Capability = {
  signature: string;
  projectId: string;
  revision: number;
  mechanismId: string;
  digest: string;
  members: G2ConstructionReport['mechanismMembers'];
  evidence: MechanismConstructionEvidence[];
  parts: G2PartSource[];
  edges: VerifiedMechanicsConnectionEdge[];
  motion: G2ProjectInspection;
};
const capabilities = new WeakMap<MechanismConstructionReport, Capability>();
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      frozen(child);
    }
    Object.freeze(value);
  }
  return value;
}
const cancelled = (options: MechanismConstructionOptions) =>
  Boolean(options.signal?.aborted || options.cancelled?.());
const currentSignature = (project: Project, id: string) =>
  mechanismIsComposed(project, id)
    ? composedCurrentSourceSignature(project, id)
    : g2CurrentSourceSignature(project, id);

/** Original-project certificate: support subproofs keep their own provenance;
 * real G2 equations, original membership, source SHA/stock and EVERY world board
 * are independently included. This is construction/material, not loaded force.
 * Only a live internally produced capability can add assembly graph edges. */
export async function inspectG2Construction(
  project: Project,
  mechanismId: string,
  options: MechanismConstructionOptions = {},
): Promise<G2ConstructionReport> {
  const started = performance.now();
  const revision = project.revision;
  const report: G2ConstructionReport = {
    projectId: project.id,
    revision,
    mechanismId,
    status: 'incomplete',
    diagnostics: [],
    evidence: [],
    elapsedMs: 0,
    g2CertificateVersion: 1,
    sourceDigest: '',
    partSources: [],
    connectionEdges: [],
    scope:
      '原始G2工程的真实板件/板材/胶面/孔轴/挡圈/导轨与机构方程、原成员和全部world材料工作范围联合构造证书。非刚性啮合/滚轮边仅表示实际连接并保留自由度；不证明受载、重力回程力、自由机架稳定或生产物理通过。',
  };
  const diagnostic = (
    code: string,
    message: string,
    severity: Diagnostic['severity'] = 'error',
    extra: Partial<Diagnostic> = {},
  ) => report.diagnostics.push({ severity, code, message, mechanismId, ...extra });
  let runtime: Awaited<ReturnType<typeof prepareIsolatedG2Runtime>> | undefined;
  let signature = '';
  let phase = 'initial';
  const finish = () => {
    report.elapsedMs = performance.now() - started;
    return report;
  };
  try {
    if (cancelled(options)) {
      diagnostic('CONSTRUCTION_CANCELLED', 'G2构造检查已取消', 'warning');
      return finish();
    }
    signature = currentSignature(project, mechanismId);
    const current = () => {
      if (project.revision !== revision || currentSignature(project, mechanismId) !== signature) {
        throw new EditorError(
          'G2_SOURCE_CHANGED',
          '检查中真实板件、板材、成员或连接已改变，同revision也不能复用构造证书',
        );
      }
    };
    const progress = (ratio: number, message: string) => {
      options.onProgress?.(ratio, message);
      current();
    };
    const mechanism = project.mechanics!.mechanisms.find((m) => m.id === mechanismId)!;
    const { id: _id, name: _name, ...members } = mechanism;
    report.mechanismMembers = structuredClone(members);
    phase = 'runtime';
    runtime = await (
      mechanismIsComposed(project, mechanismId) ? prepareIsolatedComposedRuntime : prepareIsolatedG2Runtime
    )(project, mechanismId);
    current();
    // Each copied support row explicitly identifies its verified subproblem.
    // No projected member list or projected status is relabelled as original.
    report.evidence = structuredClone(runtime.boardSourceReport.evidence).map((row) => ({
      ...row,
      details: { ...row.details, provenance: 'actual-board-support-subproblem' },
    }));
    report.diagnostics.push(...structuredClone(runtime.boardSourceReport.diagnostics));
    phase = 'part-sources';
    progress(0.1, '核对原G2成员与逐片真实SHA/板材摘要');
    const data = project.mechanics!;
    const bodies = mechanism.bodyIds.map((id) => data.bodies.find((body) => body.id === id)!);
    const owners = new Map(bodies.flatMap((body) => body.partIds.map((id) => [id, body.id] as const)));
    for (const [partId, bodyId] of owners) {
      if (cancelled(options)) {
        diagnostic('CONSTRUCTION_CANCELLED', 'G2逐片源摘要检查已取消', 'warning');
        return finish();
      }
      const part = project.parts.find((part) => part.id === partId)!;
      report.partSources.push({
        partId,
        bodyId,
        stockId: part.stockId ?? null,
        geometryDigest: await geometryDigest(part),
        designPoseDigest: await recipeDigest(
          'part-design-pose',
          { position: part.position, rotation: part.rotation, stockId: part.stockId ?? null },
          'g2-source/1',
        ),
        stockManufacturingDigest: await recipeDigest(
          'stock-manufacturing',
          getPartManufacturing(project, part),
          'g2-source/1',
        ),
      });
      current();
    }
    phase = 'connections';
    const g2 = data.g2!;
    const external = (id: string) => data.gears.find((g) => g.id === id)!;
    const internal = (id: string) => g2.internalGears.find((g) => g.id === id)!;
    const evidence = (
      check: MechanismConstructionEvidence['check'],
      id: string,
      partIds: string[],
      details: Record<string, unknown>,
    ) =>
      report.evidence.push({
        check,
        entityId: id,
        partIds: [...new Set(partIds)],
        status: 'passed',
        details: structuredClone(details),
      });
    const edge = (type: VerifiedMechanicsConnectionEdge['type'], id: string, a: string, b: string) => {
      if (a !== b) {
        report.connectionEdges.push({ type, sourceId: id, partA: a, partB: b, rigid: false });
      }
    };
    for (const id of mechanism.gearIds) {
      const gear = external(id);
      evidence('gear', id, [gear.partId], {
        record: gear,
        source: 'actual-external-profile-SHA-stock-and-runtime-binding',
      });
    }
    const checks: MechanismConstructionEvidence['check'][] = [
      'internal-gear',
      'rack',
      'cam',
      'fixed-gear-binding',
      'internal-mesh',
      'rack-mesh',
      'planetary',
      'cam-follower',
      'four-bar',
    ];
    if (runtime.definition.kind === 'composed-gear-driven') {
      const boundary = runtime.definition.boundary;
      const shaft = data.shafts.find((s) => s.id === boundary.targetShaftId)!;
      evidence('composed-boundary', shaft.id, data.bodies.find((b) => b.id === shaft.bodyId)!.partIds, {
        boundary,
        actualSelectedDriveCount: mechanism.driveIds.length,
        inputSemantics: 'derived mathematical shared-shaft boundary; no second persisted Drive or BOM entity',
        source: 'verified original working meshes and exact rigid shaft coupling',
      });
    }
    for (const [index, collection] of G2_COLLECTIONS.entries()) {
      for (const id of mechanism[G2_MEMBER_FIELDS[index]] ?? []) {
        const record = (g2[collection] as Array<{ id: string }> | undefined)?.find(
          (record) => record.id === id,
        );
        if (!record) {
          throw new EditorError('G2_INVALID_REFERENCE', '原G2成员缺少实际记录', { id });
        }
        // References, phases, DOFs, holes, materials and solved membership have
        // been checked by this runtime from the unmodified original source.
        let partIds: string[] = [];
        if ('partId' in record) {
          partIds = [(record as { partId: string }).partId];
        }
        if (collection === 'fixedGearBindings') {
          const binding = g2.fixedGearBindings.find((b) => b.id === id)!;
          partIds = [external(binding.gearId).partId];
        }
        if (collection === 'internalMeshes') {
          const mesh = g2.internalMeshes.find((m) => m.id === id)!;
          partIds = [external(mesh.pinionGearId).partId, internal(mesh.internalGearId).partId];
          edge('internal-gear-mesh', id, partIds[0], partIds[1]);
        }
        if (collection === 'rackMeshes') {
          const mesh = g2.rackMeshes.find((m) => m.id === id)!;
          const rack = g2.racks.find((r) => r.id === mesh.rackId)!;
          partIds = [external(mesh.pinionGearId).partId, rack.partId];
          edge('rack-pinion-mesh', id, partIds[0], partIds[1]);
        }
        if (collection === 'planetaries') {
          const planetary = g2.planetaries.find((r) => r.id === id)!;
          const sun = external(planetary.sunGearId).partId;
          const ring = internal(planetary.ringGearId).partId;
          const carrier = data.bodies.find((b) => b.id === planetary.carrierBodyId)!;
          partIds = [sun, ring, ...carrier.partIds];
          for (const planet of planetary.planets) {
            const part = external(planet.gearId).partId;
            partIds.push(part, planet.carrierSupportPartId);
            edge('gear-mesh', id, sun, part);
            edge('internal-gear-mesh', id, ring, part);
          }
        }
        if (collection === 'camFollowers') {
          const follower = g2.camFollowers!.find((r) => r.id === id)!;
          const cam = g2.cams.find((c) => c.id === follower.camId)!;
          const body = data.bodies.find((b) => b.id === follower.followerBodyId)!;
          partIds = [cam.partId, ...body.partIds, ...follower.rollerPartIds];
          for (const wheel of follower.rollerPartIds) {
            edge('cam-roller-contact', id, cam.partId, wheel);
          }
        }
        if (collection === 'fourBars') {
          const four = g2.fourBars!.find((r) => r.id === id)!;
          partIds = [
            four.frameBodyId,
            data.shafts.find((s) => s.id === four.inputShaftId)!.bodyId,
            four.couplerBodyId,
            data.shafts.find((s) => s.id === four.outputShaftId)!.bodyId,
          ].flatMap((id) => data.bodies.find((b) => b.id === id)!.partIds);
        }
        evidence(checks[index], id, partIds, {
          record,
          runtimeKind: runtime.kind,
          provenance: 'original-G2-record-and-actual-cuttable-Part-references',
        });
      }
    }
    phase = 'working-range';
    report.g2 = await (
      mechanismIsComposed(project, mechanismId) ? inspectComposedMechanism : inspectG2Mechanism
    )(project, mechanismId, {
      maximumIntervals: options.maximumMeshIntervals,
      cancelled: () => cancelled(options),
      onProgress: (r, message) => progress(0.1 + 0.85 * r, message),
    });
    current();
    if (report.g2.status !== 'passed' || !report.g2.completeWorkingRangeCertified) {
      report.status = report.g2.status === 'failed' ? 'failed' : 'incomplete';
      diagnostic(
        'G2_CONSTRUCTION_MATERIAL_' + report.g2.status.toUpperCase(),
        report.g2.reason ?? '原G2工程完整材料工作范围没有通过',
        report.status === 'failed' ? 'error' : 'warning',
        { partId: report.g2.affectedPartIds[0] },
      );
      report.connectionEdges = [];
      return finish();
    }
    evidence(
      'g2-world-motion',
      mechanismId,
      project.parts.map((p) => p.id),
      {
        completeCycleCertified: report.g2.completeCycleCertified,
        completeDriveCycleCertified: report.g2.completeDriveCycleCertified,
        completeWorkingRangeCertified: report.g2.completeWorkingRangeCertified,
        inputRangeRad: report.g2.inputRangeRad,
        repeatInputTurns: report.g2.repeatInputTurns,
        driveCycleInputTurns: report.g2.driveCycleInputTurns,
        consideredPairs: report.g2.consideredPairs,
        checkedPairs: report.g2.checkedPairs,
        provenance: 'complete-original-world-geometry',
      },
    );
    phase = 'certificate';
    report.sourceDigest = await recipeDigest(
      'g2-original-construction-source',
      { signature },
      'g2-construction/1',
    );
    current();
    progress(1, '原G2工程联合构造与完整材料证书已核验');
    if (cancelled(options)) {
      diagnostic('CONSTRUCTION_CANCELLED', 'G2构造完成回调中已取消，不能放行', 'warning');
      report.connectionEdges = [];
      return finish();
    }
    current();
    report.status = 'passed';
    frozen(report.mechanismMembers);
    frozen(report.evidence);
    frozen(report.partSources);
    frozen(report.connectionEdges);
    frozen(report.g2);
    capabilities.set(report, {
      signature,
      projectId: project.id,
      revision,
      mechanismId,
      digest: report.sourceDigest,
      members: report.mechanismMembers,
      evidence: report.evidence,
      parts: report.partSources,
      edges: report.connectionEdges,
      motion: report.g2,
    });
    return finish();
  } catch (error) {
    // Rejections may be null/undefined/non-Error values. Reporting them must
    // never throw a second exception or invoke the failing callback again.
    report.connectionEdges = [];
    const e =
      error && typeof error === 'object'
        ? (error as { code?: string; message?: string; details?: { diagnostics?: Diagnostic[] } })
        : {};
    const code = typeof e.code === 'string' ? e.code : 'G2_CONSTRUCTION_EXCEPTION';
    const sourceFailed =
      code === 'G2_BOARD_CONSTRUCTION_UNVERIFIED' &&
      e.details?.diagnostics?.some((d) => d.severity === 'error');
    const unresolved =
      options.signal?.aborted ||
      error instanceof TypeError ||
      code === 'G2_CONSTRUCTION_EXCEPTION' ||
      /SOURCE_CHANGED|STALE|UNSUPPORTED|UNSOLVED|INCOMPLETE|MISSING|UNBOUND|CANCELLED/.test(code) ||
      (code === 'G2_BOARD_CONSTRUCTION_UNVERIFIED' && !sourceFailed);
    const message =
      typeof e.message === 'string'
        ? e.message
        : typeof error === 'string'
          ? error
          : '构造检查收到非标准异常（' + (error === null ? 'null' : typeof error) + '），未完成核验。';
    logDiagnostic({
      level: 'error',
      category: 'mechanics',
      event: 'construction-error',
      message,
      context: {
        projectId: project.id,
        revision,
        phase,
        errorCode: code,
        stack: error instanceof Error ? error.stack : undefined,
      },
    });
    report.status = unresolved ? 'incomplete' : 'failed';
    diagnostic(code, message, unresolved ? 'warning' : 'error');
    return finish();
  } finally {
    runtime?.dispose();
  }
}

/** Exact synchronous freshness at the assembly boundary; no frame sampling or
 * assets clone. Worker/JSON copies cannot fabricate this internal capability. */
export function isG2ConstructionCurrent(
  project: Project,
  report: MechanismConstructionReport,
): report is G2ConstructionReport {
  const capability = capabilities.get(report);
  if (
    !capability ||
    report.g2CertificateVersion !== 1 ||
    report.status !== 'passed' ||
    report.projectId !== capability.projectId ||
    report.revision !== capability.revision ||
    report.mechanismId !== capability.mechanismId ||
    report.sourceDigest !== capability.digest
  ) {
    return false;
  }
  const g2 = report as G2ConstructionReport;
  if (
    g2.mechanismMembers !== capability.members ||
    g2.evidence !== capability.evidence ||
    g2.partSources !== capability.parts ||
    g2.connectionEdges !== capability.edges ||
    g2.g2 !== capability.motion ||
    project.id !== capability.projectId ||
    project.revision !== capability.revision
  ) {
    return false;
  }
  try {
    return currentSignature(project, report.mechanismId) === capability.signature;
  } catch {
    return false;
  }
}
export function verifiedG2ConstructionEdges(
  project: Project,
  report: MechanismConstructionReport,
): readonly VerifiedMechanicsConnectionEdge[] {
  return isG2ConstructionCurrent(project, report) ? report.connectionEdges : [];
}
