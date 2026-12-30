import { escapeHtml as esc } from '../ui/fields';
import type { MechanismCheckReport } from '../mechanics/check-tools';

const names = {
  part: '实际板件',
  'generated-module': '构件配方',
  'body-glue': '真实胶接体',
  shaft: '板件轴系',
  'motion-joint': '孔座与运动副',
  gear: '参数齿轮',
  mesh: '真实齿面啮合',
  'slider-crank': '曲柄滑块',
  'internal-gear': '内齿圈板件',
  rack: '齿条板件',
  cam: '凸轮板件',
  'fixed-gear-binding': '真实固定齿轮',
  'internal-mesh': '内齿真实啮合',
  'rack-mesh': '齿条真实啮合',
  planetary: '真实行星轮架',
  'cam-follower': '真实凸轮从动件',
  'four-bar': '真实四杆销副',
  'g2-world-motion': '完整世界材料运动',
  'composed-boundary': '共享轴来源',
};
export function mechanismConstructionHTML(report: MechanismCheckReport) {
  const labels = { passed: '已通过', failed: '未通过', incomplete: '尚未完成' };
  const focus = (partIds: string[]) =>
    partIds.length
      ? `<button data-mechanism-focus="${esc(JSON.stringify([...new Set(partIds)]))}" data-project="${esc(report.projectId)}">定位板件</button>`
      : '';
  const g2 = report.g2;
  const heading = g2
    ? g2.repeatInputTurns
      ? '构造与完整周期'
      : g2.driveCycleInputTurns
        ? '构造与驱动周期'
        : '构造与有限行程'
    : report.motion
      ? '构造与完整周期'
      : '机构构造';
  const range = g2
    ? [
        `<p>`,
        g2.repeatInputTurns
          ? `完整姿态周期：${esc(g2.repeatInputTurns)} 输入圈`
          : g2.driveCycleInputTurns
            ? `驱动周期：${esc(g2.driveCycleInputTurns)} 输入圈；滚轮保留累计自转，不声称全部板件姿态重复`
            : `实际工作范围：${g2.inputRangeRad?.map((a) => ((a * 180) / Math.PI).toFixed(2) + '°').join(' 至 ') ?? '未确定'}`,
        ` · ${g2.consideredPairs} 对真实板件 · ${g2.completeWorkingRangeCertified ? '连续几何已证明' : '未完成连续证明'}`,
        `</p>`,
      ].join('')
    : report.motion
      ? `<p>完整周期：${esc(report.motion.inputTurnsPerCycle)} 输入圈 · ${report.motion.consideredPairCount} 对真实板件 · ${report.motion.completeCycleCertified ? '连续几何已证明' : '未完成连续证明'}</p>`
      : '';
  const pairs = g2?.pairs.filter((p) => p.reason || p.proof === 'unresolved') ?? [];
  return [
    `<section class="mechanics-report" data-mechanism-report-project="${esc(report.projectId)}" data-revision="${report.revision}">\n`,
    `    <h2>${heading} ${labels[report.status]}</h2><p>源版本 ${report.revision} · ${(report.elapsedMs / 1000).toFixed(2)} 秒`,
    `${g2 ? ` · ${g2.checkedPairs} 对已核验材料` : ` · ${report.evidence.length} 项材料与连接证据`}`,
    `</p>${range}\n`,
    `    <p class="mc-warnings">此检查不代表受载物理、材料强度及生产资料通过。</p><p>${esc(report.scope)}</p>\n`,
    `    <p class="mechanics-stale mc-warnings" hidden>工程已改变，此报告不能用于当前版本。</p>\n    `,
    report.diagnostics
      .map(
        (d) =>
          `<article class="diagnostic ${d.severity}"><b>${esc(d.code)}</b><p>${esc(d.message)}</p>${focus([d.partId, d.relatedPartId].filter(Boolean) as string[])}</article>`,
      )
      .join(''),
    `\n    `,
    pairs
      .map((p) =>
        [
          `<article class="diagnostic error"><p>${esc(p.reason ?? '实际材料对未完成')} `,
          `${p.inputAngleRad === undefined ? '' : `输入角 ${((p.inputAngleRad * 180) / Math.PI).toFixed(2)}°`}`,
          `</p>${focus(p.partIds)}</article>`,
        ].join(''),
      )
      .join(''),
    `\n    `,
    report.evidence.length
      ? [
          `<table class="mc-graph-table">`,
          `<thead>`,
          `<tr>`,
          `<th>检查项</th>`,
          `<th>结果</th>`,
          `<th>真实板件</th></tr></thead>`,
          `<tbody>`,
          report.evidence
            .map(
              (e) =>
                `<tr><td>${names[e.check]}</td><td>${labels[e.status]}</td><td>${e.partIds.length} 片 ${focus(e.partIds)}</td></tr>`,
            )
            .join(''),
          `</tbody></table>`,
        ].join('')
      : '',
    `\n`,
    `    </section>`,
  ].join('');
}
