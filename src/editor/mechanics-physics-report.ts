import { escapeHtml as esc } from '../ui/fields';
import type { Project } from '../core/types';
import {
  hasCompleteGroundPhysicsInterval,
  type MechanismPhysicsEnvelope,
} from '../mechanics/ground-physics-coverage';

const labels = { passed: '已通过', failed: '未通过', incomplete: '尚未完成', cancelled: '已取消' };
const issueNames: Record<string, string> = {
  SINGLE_STEP_ENERGY_BUDGET: '一个计算步的能量变化超出数值可靠性要求，该步未被接受。',
  TRAJECTORY_ENERGY_BUDGET: '累计真实位移功或数值修正增能超出要求。',
  TRAJECTORY_WORK_DISCREPANCY: '实际扭矩与位移计算的功和求解器账本不一致，结果尚不可靠。',
  INPUT_CYCLE_UNFINISHED: '输入轴没有完成请求方向和圈数，请检查实际驱动力、负载及覆盖时长。',
  POSITION_CORRECTION_EXCEEDED: '所需位置修正超过数值门槛，尚不能确认这段运动。',
};
const percent = (value: number) => (Number.isFinite(value) ? (value * 100).toFixed(5) + '%' : '未验证');
/** Every result retains the actual support model and its measured scope. */
export function mechanismPhysicsHTML(report: MechanismPhysicsEnvelope, project?: Project) {
  const ground = report.model === 'ideal-free-ground-board-mechanism-boundary-contact';
  const name = (ids: string[]) =>
    ids.map((id) => project?.parts.find((p) => p.id === id)?.code ?? id).join('、');
  const focus = (ids: string[]) =>
    ids.length
      ? `<button data-mechanism-focus="${esc(JSON.stringify([...new Set(ids)]))}" data-project="${esc(report.projectId)}">定位板件</button>`
      : '';
  return [
    `<section class="mechanics-report" data-mechanism-report-project="${esc(report.projectId)}" data-revision="${report.revision}">\n`,
    `    <h2>${ground ? '自由机架' : '受限机架'}受载 ${labels[report.status]}</h2><p>源版本 ${report.revision} · ${report.sourcePartIds.length} 片实际板件 · ${(report.elapsedMs / 1000).toFixed(2)} 秒计算</p>\n`,
    `    <p class="mc-warnings">`,
    `${ground ? '机架保留六个自由度，由实际板件的地面接触及声明的库仑摩擦支撑。孔轴及导轨采用理想居中刚性；密度、摩擦和木料胶水强度未经实物标定，结果限于所列条件与区间。' : '机架采用理想外部支撑，轴孔及销副居中，摩擦为零。自由机架与地面受载、材料及胶水强度尚未证明；此结果不能作为生产放行。'}`,
    `</p>\n`,
    `    <p class="mechanics-stale mc-warnings" hidden>工程已改变，此报告不能用于当前版本。</p>\n    `,
    report.reason
      ? `<article class="diagnostic error"><p>${esc(report.reason)}</p>${focus(report.sourcePartIds)}</article>`
      : '',
    `\n    `,
    ground && report.executionError
      ? [
          `<details class="mc-details">`,
          `<summary>程序异常详情 · `,
          `${report.executionError.direction === 'reverse' ? '反向' : report.executionError.direction === 'forward' ? '正向' : '准备阶段'}`,
          ` · 已计算 ${report.executionError.simulatedSeconds.toFixed(5)} s / ${report.executionError.steps} 步</summary><p>`,
          esc(report.executionError.code),
          ` · `,
          esc(report.executionError.phase),
          `</p>`,
          `<pre>${esc(report.executionError.stack ?? report.executionError.message)}</pre><p>这是计算程序异常，不能据此判断板件结构不合格；诊断日志保留相同错误位置。</p></details>`,
        ].join('')
      : '',
    `\n`,
    `    <table class="mc-graph-table">`,
    `<thead>`,
    `<tr>`,
    `<th>方向 / 覆盖</th>`,
    `<th>材料与轨迹</th>`,
    `<th>校正 / 能量</th>`,
    `<th>结果</th></tr></thead>`,
    `<tbody>`,
    report.directions
      .map((d) => {
        const p = d.physical;
        const isGround = 'groundCertifiedIntervals' in p;
        const complete = isGround
          ? hasCompleteGroundPhysicsInterval(p)
          : p.trajectoryCertification === 'complete';
        const overlap = isGround ? p.maximumAcceptedMaterialOverlapMm : p.maximumAcceptedOverlapDepthMm;
        const gain = isGround ? p.relativeProjectionPositiveEnergy : p.relativeAcceptedProjectionEnergyAdded;
        return [
          `<tr>`,
          `<td>${d.direction === 'forward' ? '正向' : '反向'} · ${Math.abs(p.inputTurns).toFixed(3)} 圈`,
          `<br>${p.simulatedSeconds.toFixed(3)}${isGround ? ` / ${p.requestedSeconds.toFixed(3)}` : ''} s · ${p.steps} 步`,
          isGround
            ? [
                `<br>地面 ${p.conditions.groundYmm} mm · 摩擦 ${p.conditions.groundFrictionCoefficient}`,
                `<br>${p.conditions.driveReaction === 'frame' ? '机架内部驱动反力' : '外部手摇力矩'} · 响应 ${p.conditions.velocityGainPerSec ?? '未记录'} s⁻¹`,
                `<br>机架位移 ${p.maximumBaseDisplacementMm.toFixed(5)} mm<br>下落 ${p.maximumBaseDropMm.toFixed(5)} mm · 倾转 ${((p.maximumBaseRotationRad * 180) / Math.PI).toFixed(5)}°`,
              ].join('')
            : '',
          `</td>`,
          `<td>${complete ? '请求区间材料已覆盖' : '请求区间未完成'}<br>最大接受穿透 ${overlap.toFixed(5)} mm`,
          isGround
            ? [
                `<br>地面 ${p.groundCertifiedIntervals}/${p.steps} · 材料 ${p.materialCertifiedIntervals}/${p.steps}`,
                `<br>`,
                `${p.pinClosure ? `真实销副闭合 ${p.pinClosure.certifiedIntervals}/${p.steps}` : `齿面传力 ${p.acceptedToothImpulseTicks} 步`}`,
                `<br>真实功 ${p.trajectoryWorkCertifiedIntervals ?? '未验证'}/${p.steps}<br>逐步能量 ${p.singleStepEnergyCertifiedIntervals ?? '未验证'}/${p.steps}`,
              ].join('')
            : '',
          `</td>`,
          `<td>最大位置修正 ${p.maximumCorrectionMm.toFixed(5)} mm<br>累计修正增能 ${percent(gain)}`,
          isGround
            ? [
                `<br>真实位移功残差 ${percent(p.relativeTrajectoryEnergyResidual)}<br>单步最大功残差 ${percent(p.maximumSingleStepWorkResidualRatio)}`,
                `<br>单步最大增能 ${percent(p.maximumSingleStepRepairGainRatio)}`,
              ].join('')
            : '',
          `</td>`,
          `<td>${labels[p.status]}`,
          p.problem
            ? [
                `<p>${esc(issueNames[p.problem.code] ?? p.problem.message)}<br>${p.problem.timeSec.toFixed(5)} s</p>`,
                `<details>`,
                `<summary>计算详情</summary><p>${esc(p.problem.code)}<br>${esc(p.problem.message)}</p></details>`,
                `${focus(isGround ? (p.problem.partId ? [p.problem.partId] : p.sourcePartIds) : p.partIds.flat())}`,
              ].join('')
            : '',
          `</td></tr>`,
        ].join('');
      })
      .join(''),
    `</tbody></table>\n    `,
    report.preparation
      ? [
          `<details class="mc-details">`,
          `<summary>实际质量与板件来源</summary>`,
          `${
            report.preparation.actualBodies
              ?.filter((body) => body.role !== 'frame')
              .map(
                (body) =>
                  `<p>${esc(({ input: '输入杆', coupler: '连杆', output: '输出杆' } as Record<string, string>)[body.role] ?? body.role)}：${esc(name(body.partIds))} ${focus(body.partIds)}</p>`,
              )
              .join('') ?? ''
          }`,
          report.preparation.rotorPartIds.map((ids) => `<p>${esc(name(ids))} ${focus(ids)}</p>`).join(''),
          report.preparation.loadPartIds
            .map((ids) => `<p>连杆 / 滑块：${esc(name(ids))} ${focus(ids)}</p>`)
            .join(''),
          `<p>机架：${esc(name(report.supportedFramePartIds))} ${focus(report.supportedFramePartIds)}</p></details>`,
        ].join('')
      : '',
    `\n`,
    `  </section>`,
  ].join('');
}
