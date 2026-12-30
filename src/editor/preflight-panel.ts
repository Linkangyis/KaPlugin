import { escapeHtml as esc } from '../ui/fields';
import type { Diagnostic, Project } from '../core/types';
import type { AssemblyReport } from '../manufacturing/assembly-inspection';
import type { ProductionCheck } from '../manufacturing/preflight';
import type { PhysicsReport } from '../physics/types';
import { physicsReportHTML } from './physics-panel';
import { solidInspectionSummary } from '../manufacturing/solid-inspection';
import { mechanismProductionStages, type MechanismProductionReport } from '../mechanics/production-check';
import { mechanismPhysicsHTML } from './mechanics-physics-report';
import { mechanismConstructionHTML } from './mechanics-report';
export { mountTaskProgress as mountAssemblyProgress } from './task-progress';
import './preflight-panel.css';
export interface PreflightView {
  projectId: string;
  revision: number;
  valid: boolean;
  diagnostics: Diagnostic[];
  checks?: ProductionCheck[];
  assembly?: AssemblyReport | null;
  physics?: PhysicsReport | null;
  mechanismPhysics?: MechanismProductionReport;
  physicsSkippedReason?: string;
}

const statusNames = {
  passed: '通过',
  warning: '需确认',
  failed: '不通过',
  incomplete: '未完成',
  cancelled: '已取消',
  skipped: '未执行',
};
function productionMechanismsHTML(report: MechanismProductionReport) {
  const focus = (ids: string[]) =>
    ids.length
      ? `<button data-mechanism-focus="${esc(JSON.stringify([...new Set(ids)]))}" data-project="${esc(report.projectId)}">定位机构板件</button>`
      : '';
  return [
    `<section class="preflight-mechanisms">`,
    `<h2>机构生产检查</h2><p class="preflight-note">每个机构分别核对构造、完整运动范围和受载。几何通过不代表生产受载通过。</p>`,
    report.checks
      .map((row) => {
        const stages = mechanismProductionStages(row);
        const c = row.construction;
        const m = c?.motion;
        const partIds = row.sourcePartIds ?? [...new Set(c?.evidence.flatMap((e) => e.partIds) ?? [])];
        return [
          `<article class="preflight-mechanism">`,
          `<header>`,
          `<div>`,
          `<h3>${esc(row.name ?? row.mechanismId)}</h3><p>${partIds.length} 片机构板件 · 源版本 ${report.revision}</p></div>${focus(partIds)}`,
          `</header>`,
          `<div class="preflight-mechanism-stages">`,
          (
            [
              ['construction', '构造与连接'],
              ['motion', '完整周期 / 有限行程'],
              ['physics', '受载与稳定性'],
            ] as const
          )
            .map(
              ([key, label]) =>
                `<div class="preflight-check ${stages[key]}"><span>${label}</span><b>${statusNames[stages[key]]}</b></div>`,
            )
            .join(''),
          `</div>\n  `,
          `${
            c
              ? [
                  `<details class="preflight-mechanism-details" `,
                  stages.construction !== 'passed' || stages.motion !== 'passed' ? 'open' : '',
                  `>`,
                  `<summary>构造与运动明细 · ${c.evidence.length} 项真实证据</summary>${mechanismConstructionHTML(c)}`,
                  m
                    ? [
                        `<p class="preflight-note">已检查 ${m.checkedPairCount} / ${m.consideredPairCount} 对板件 · ${m.certifiedIntervals} 个连续区间 · ${m.directions.map((d) => (d === 'forward' ? '正向' : '反向')).join('、')}`,
                        `</p>`,
                        m.pairs
                          .filter((p) => p.reason || p.witness || p.proof === 'unresolved')
                          .map((p) =>
                            [
                              `<div class="diagnostic error"><p>`,
                              esc(p.reason ?? '实际运动材料发生碰撞或尚未完成证明'),
                              p.witness
                                ? ` · 输入角 ${((p.witness.inputAngleRad * 180) / Math.PI).toFixed(3)}°`
                                : '',
                              `</p>${focus(p.partIds)}</div>`,
                            ].join(''),
                          )
                          .join(''),
                      ].join('')
                    : '',
                  `</details>`,
                ].join('')
              : `<p class="preflight-note">${esc(row.constructionError ?? '机构构造尚未执行。')}</p>`
          }`,
          `\n  `,
          `${
            row.physics
              ? [
                  `<details class="preflight-mechanism-details" ${stages.physics !== 'passed' ? 'open' : ''}>`,
                  `<summary>受载与稳定性明细 · ${statusNames[stages.physics]}</summary>${mechanismPhysicsHTML(row.physics)}`,
                  `</details>`,
                ].join('')
              : `<p class="preflight-mechanism-load ${stages.physics}"><b>受载与稳定性：${statusNames[stages.physics]}</b><span>${esc(row.physicsReason ?? '构造与完整运动范围完成后，才能进行机构受载检查。')}</span></p>`
          }`,
          `</article>`,
        ].join('');
      })
      .join(''),
    `</section>`,
  ].join('');
}
export function preflightPanelHTML(report: PreflightView) {
  const physicsKeys = new Set(report.physics?.diagnostics.map((d) => d.code + d.message));
  const issues = report.diagnostics
    .map((d, index) => ({ d, index }))
    .filter(({ d }) => !physicsKeys.has(d.code + d.message));
  const errors = issues.filter(({ d }) => d.severity === 'error');
  const warnings = issues.filter(({ d }) => d.severity === 'warning');
  const checks = report.checks || [
    {
      id: 'assembly',
      name: '实体、连接与装配路径',
      status: report.valid ? 'passed' : 'failed',
    } as ProductionCheck,
  ];
  const names = statusNames;
  const item = ({ d, index }: { d: Diagnostic; index: number }) =>
    [
      `<div class="diagnostic ${d.severity}">`,
      `<div class="preflight-issue-heading"><b>${esc(d.code)}</b>`,
      d.partId ||
      d.relatedPartId ||
      d.jointId ||
      d.stepId ||
      d.moduleId ||
      d.mechanismId ||
      d.code === 'ASSEMBLY_DISCONNECTED' ||
      d.code === 'SOLID_INTERSECTION_SUMMARY'
        ? `<button data-action="preflight-focus" data-id="${index}">定位相关片件</button>`
        : '',
      `</div><p>${esc(d.message)}</p></div>`,
    ].join('');
  return [
    `<section class="preflight-report" data-production-report-project="${esc(report.projectId)}" data-production-report-revision="${report.revision}">`,
    `<div class="physics-result-title ${report.valid ? 'passed' : 'failed'}"><b>${report.valid ? '预检通过' : '预检未通过'}`,
    `</b>`,
    `<span>${report.diagnostics.filter((d) => d.severity === 'error').length} 条错误诊断 · ${report.diagnostics.filter((d) => d.severity === 'warning').length} 个提示</span></div><p class="preflight-stale" hidden>工程已改变，此报告已过期，请重新检查。</p>`,
    `<div class="preflight-checks">`,
    checks
      .map(
        (c) =>
          `<div class="preflight-check ${c.status}" title="${esc(c.detail || '')}"><span>${esc(c.name)}</span><b>${names[c.status]}</b></div>`,
      )
      .join(''),
    `</div>`,
    report.assembly?.solids
      ? `<p class="preflight-note">${esc(solidInspectionSummary(report.assembly.solids))}</p>`
      : '',
    report.physicsSkippedReason ? `<p class="preflight-note">${esc(report.physicsSkippedReason)}</p>` : '',
    `${errors.map(item).join('')}`,
    warnings.length
      ? `<details class="preflight-warnings" ${errors.length ? '' : 'open'}><summary>需要确认的提示 ${warnings.length}</summary>${warnings.map(item).join('')}</details>`
      : '',
    report.assembly?.paths ? `<p class="preflight-note">${esc(report.assembly.paths.scope)}</p>` : '',
    `${report.physics ? physicsReportHTML(report.physics) : ''}`,
    report.mechanismPhysics ? productionMechanismsHTML(report.mechanismPhysics) : '',
    `</section>`,
  ].join('');
}
export function preflightPartIds(report: PreflightView, index: number, project: Project) {
  const d = report.diagnostics[index];
  if (!d) {
    return [];
  }
  const ids = [d.partId, d.relatedPartId].filter((id): id is string => !!id);
  if (d.jointId) {
    const joint = project.joints.find((j) => j.id === d.jointId);
    if (joint) {
      ids.push(joint.partA, joint.partB);
    }
  }
  if (!ids.length && d.stepId) {
    ids.push(...(project.steps.find((s) => s.id === d.stepId)?.partIds || []));
  }
  if (!ids.length && d.moduleId) {
    ids.push(...(project.modules.find((m) => m.id === d.moduleId)?.partIds || []));
  }
  if (d.code === 'ASSEMBLY_DISCONNECTED') {
    ids.push(...(report.assembly?.connections?.connectedComponents.flat() || []));
  }
  if (d.code === 'SOLID_INTERSECTION_SUMMARY') {
    ids.push(...(report.assembly?.solids?.affectedPartIds || []));
  }
  if (!ids.length && d.mechanismId) {
    const mechanism = project.mechanics?.mechanisms.find((m) => m.id === d.mechanismId);
    if (mechanism) {
      ids.push(
        ...mechanism.bodyIds.flatMap(
          (id) => project.mechanics!.bodies.find((body) => body.id === id)?.partIds ?? [],
        ),
      );
    }
  }
  const existing = new Set(project.parts.map((p) => p.id));
  return [...new Set(ids)].filter((id) => existing.has(id));
}
