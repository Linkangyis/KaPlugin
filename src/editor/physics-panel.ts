import { escapeHtml as esc, field, select, actionButton } from '../ui/fields';
import './physics-panel.css';
import type { Project } from '../core/types';
import { getPhysicsSettings, type PhysicsReport } from '../physics/types';

export function physicsSettingsHTML(project: Project) {
  const s = getPhysicsSettings(project);
  const fields = [
    ['durationSec', '模拟时长 s', 0.5, 10, 0.5],
    ['displacementThresholdMm', '大幅位移 mm', 0.1, 100, 0.1],
    ['dropThresholdMm', '掉落阈值 mm', 0.1, 100, 0.1],
    ['rotationThresholdDeg', '转动阈值 °', 1, 180, 1],
    ['groundYmm', '地面 Y / mm', -100000, 100000, 1],
    ['friction', '接触摩擦', 0, 2, 0.05],
    ['densityKgM3', '密度 kg/m³', 50, 3000, 50],
  ] as const;
  return [
    `<section class="physics-settings">`,
    `<h4>物理稳定性检查</h4>`,
    `<form data-form="physics">`,
    `<div class="form-grid">`,
    ...fields.map(([key, label, min, max, step]) =>
      field(label, key, s[key], 'number', `min="${min}" max="${max}" step="${step}"`),
    ),
    select('机构受载范围', 'mechanismLoadMode', s.mechanismLoadMode ?? 'duration', [
      ['duration', '按设定时长'],
      ['full-cycle', '完整输入周期'],
    ]),
    field(
      '机构每向时长 s（按时长模式）',
      'mechanismDurationSec',
      s.mechanismDurationSec ?? 1,
      'number',
      'min="0.001" step="any"',
    ),
    '</div>',
    '<p class="inline-note">机构受载默认正反每向 1 秒，可自行调整；完整周期模式按传动比和转速计算时长。参数随工程保存，生产检查与生产包共用；短时受载只证明所列时段。</p>',
    `<div class="form-actions">`,
    `<button type="submit" class="primary">应用物理参数</button>`,
    actionButton('physics-check', '单独检查'),
    `</div></form><p class="inline-note">检查全部纸片，包括隐藏和锁定项。插接按真实孔槽接触；明确的胶接按固定连接。超过阈值将阻止生产包导出。</p></section>`,
  ].join('');
}
export function physicsReportHTML(r: PhysicsReport) {
  const unreliable = r.error?.code === 'PHYSICS_CONTACT_QUALITY_ERROR';
  const completed = r.status !== 'error';
  const hasRecords = completed || (unreliable && r.parts.length > 0);
  const passed = completed && r.passed;
  const bad = completed ? r.parts.filter((p) => p.failed) : [];
  const modules = completed ? r.modules.filter((m) => m.failed) : [];
  const title = unreliable
    ? '物理结果不可靠'
    : !completed
      ? '物理模拟未完成'
      : passed
        ? '物理模拟通过'
        : '物理模拟不通过';
  const notes = r.diagnostics.filter(
    (d) =>
      !['PHYSICS_PASSED', 'PHYSICS_FAILED', 'PHYSICS_MODULE_MOVED', 'PHYSICS_ASSEMBLY_MOVED'].includes(
        d.code,
      ),
  );
  const assemblies = completed ? (r.assemblies || []).filter((a) => a.failed) : [];
  return [
    `<section class="physics-report" data-physics-report-project="${esc(r.projectId)}" data-physics-report-revision="${r.revision}">`,
    `<div class="physics-result-title ${passed ? 'passed' : 'failed'}"><b>${title}`,
    `</b>`,
    `<span>`,
    `${hasRecords ? `${r.bodyCount} 片 · ${r.settings.durationSec} 秒重力测试` : `待检查 ${r.bodyCount} 片 · 计划模拟 ${r.settings.durationSec} 秒`}`,
    `</span></div><p class="physics-stale" hidden>工程已修改或切换，此报告已不是当前设计的检查结果，请重新检查。</p>`,
    unreliable
      ? '<p class="physics-error" role="alert">模拟数值接触复核不通过，位移记录仅供排查计算问题，不能据此判断实物松脱或结构稳定；本次检查不能视为通过，禁止导出生产包。</p>'
      : '',
    `${
      hasRecords
        ? [
            `<p class="physics-summary">${unreliable ? '仅供诊断的数值结果：' : ''}最大位移 <strong>${r.maxDisplacementMm.toFixed(2)} mm</strong> / 阈值 ${r.settings.displacementThresholdMm} mm；最大下落 `,
            `<strong>${r.maxDropMm.toFixed(2)} mm</strong> / 阈值 ${r.settings.dropThresholdMm} mm；最大转动 ${r.maxRotationDeg.toFixed(1)}° / 阈值 ${r.settings.rotationThresholdDeg}°。</p>`,
          ].join('')
        : unreliable
          ? ''
          : '<p class="physics-error" role="alert">尚无完整位移结果，无法判定零件是否稳定；本次检查不能视为通过，禁止导出生产包。修复问题后请重新检查。</p>'
    }`,
    r.error ? `<p class="physics-error">${esc(r.error.message)}</p>` : '',
    `\n `,
    assemblies.length
      ? [
          `<div class="physics-section-title"><b>胶接总装整体运动 ${assemblies.length}`,
          `</b></div><p class="physics-summary">以下片件内部相对姿态保持固定，是总装整体移动或倾倒，不能逐片解释为脱胶。请检查承托和地面高度。</p>`,
          assemblies
            .map(
              (a) =>
                `<div class="diagnostic warning"><b>${a.partIds.length} 片胶接总装 · 下落 ${a.maxDropMm.toFixed(2)} mm</b><p>${esc(a.partCodes.join('、'))}</p></div>`,
            )
            .join(''),
        ].join('')
      : '',
    `\n `,
    modules.length
      ? [
          `<div class="physics-section-title"><b>涉及超阈值运动的模块 ${modules.length}</b>`,
          `<button data-action="physics-focus" data-id="all">定位全部异常零件</button></div>`,
          `<div class="physics-table-wrap">`,
          `<table class="physics-table">`,
          `<thead>`,
          `<tr>`,
          `<th>模块</th>`,
          `<th>异常 / 总数</th>`,
          `<th>最大位移</th>`,
          `<th>最大下落</th>`,
          `<th>最大转动</th>`,
          `<th></th></tr></thead>`,
          `<tbody>`,
          modules
            .map((m) =>
              [
                `<tr>`,
                `<td>`,
                `<strong>${esc(m.moduleName)}</strong>`,
                `<small>${esc(m.moduleId || '未分组')}</small></td>`,
                `<td>${m.movedPartIds.length} / ${m.partCount}</td>`,
                `<td>${m.maxDisplacementMm.toFixed(2)} mm</td>`,
                `<td>${m.maxDropMm.toFixed(2)} mm</td>`,
                `<td>${m.maxRotationDeg.toFixed(1)}°</td>`,
                `<td>`,
                `<button data-action="physics-focus" data-id="module:${esc(m.moduleId || '')}">定位模块</button></td></tr>`,
              ].join(''),
            )
            .join(''),
          `</tbody></table></div>`,
        ].join('')
      : passed
        ? '<p class="physics-pass-note">所有纸片在本次模拟中均未超过设定阈值。</p>'
        : '',
    `\n `,
    bad.length
      ? `<div class="physics-section-title"><b>大幅移动的零件 ${bad.length}</b></div>${partTable(bad)}`
      : '',
    `\n `,
    hasRecords
      ? [
          `<p class="physics-compute-info">`,
          `${r.cache?.trajectoryReused ? '已按新阈值复核运动记录' : r.cache?.shared ? '同一结构共用本次计算' : r.cache?.hit ? `结构与物理参数未变，复用完整结果（原计算 ${(r.elapsedMs / 1000).toFixed(2)} 秒）` : `本次计算 ${(r.elapsedMs / 1000).toFixed(2)} 秒`}`,
          ` · ${r.rigidBodyCount} 个动态刚体 / ${r.colliderCount} 个碰撞体${r.convexCellCount === undefined ? '' : `（保留 ${r.convexCellCount} 个实体单元）`}`,
          `</p>`,
        ].join('')
      : '',
    `\n `,
    hasRecords && r.parts.length
      ? `<details class="physics-details"><summary>查看全部 ${r.parts.length} 片的位移记录${unreliable ? '（仅供诊断）' : ''}</summary>${partTable(r.parts, unreliable)}</details>`
      : '',
    `\n `,
    r.glueAssumptions?.jointCount
      ? [
          `<div class="diagnostic warning"><b>胶接前提：${r.glueAssumptions.jointCount} 处按已涂胶并固化计算</b><p>`,
          r.glueAssumptions.glueOnlyParts.length
            ? `以下零件仅记录了胶接，没有插接连接：${r.glueAssumptions.glueOnlyParts.map((p) => `${esc(p.code)} ${esc(p.name)}`).join('、')}。`
            : '',
          `如果实物没有涂胶，应先纠正对应胶接记录再检查；没有插槽的片件不会自动获得固定。</p></div>`,
        ].join('')
      : '',
    `\n `,
    r.contactQuality
      ? [
          `<p class="physics-compute-info">末态接触复核：${r.contactQuality.status === 'passed' ? '通过' : '结果不可靠'} · 数值容差 ${r.contactQuality.toleranceMm} mm`,
          r.numerics ? ` · 内部步长 ${(r.numerics.integrationStepSeconds * 1000).toFixed(2)} ms` : '',
          `。此数值容差不是刀线或插接加工公差。</p>`,
        ].join('')
      : '',
    `\n`,
    ` <details class="physics-details">`,
    `<summary>模拟条件与计算范围</summary><p>`,
    esc(r.scope),
    `</p><p>地面 Y=${r.settings.groundYmm} mm；摩擦系数 ${r.settings.friction}；密度 ${r.settings.densityKgM3} kg/m³${completed ? `；有效胶接 ${r.fixedGlueCount} 处` : ''}。${r.engine} `,
    esc(r.engineVersion),
    `，步长 ${(r.stepSeconds * 1000).toFixed(2)} ms。</p></details>\n `,
    notes.map((n) => `<div class="diagnostic ${n.severity}"><p>${esc(n.message)}</p></div>`).join(''),
    `</section>`,
  ].join('');
}
function partTable(parts: PhysicsReport['parts'], unreliable = false) {
  return [
    `<div class="physics-table-wrap">`,
    `<table class="physics-table">`,
    `<thead>`,
    `<tr>`,
    `<th>零件</th>`,
    `<th>模块</th>`,
    `<th>最大位移</th>`,
    `<th>最大下落</th>`,
    `<th>转动</th>`,
    `<th>判定</th>`,
    `<th></th></tr></thead>`,
    `<tbody>`,
    parts
      .map((p) =>
        [
          `<tr class="${p.failed && !unreliable ? 'movement-failed' : ''}">`,
          `<td>`,
          `<strong>${esc(p.code)}</strong>`,
          `<small>${esc(p.name)}</small></td>`,
          `<td>${esc(p.moduleName)}</td>`,
          `<td>${p.maxDisplacementMm.toFixed(2)} mm</td>`,
          `<td>${p.maxDropMm.toFixed(2)} mm</td>`,
          `<td>${p.maxRotationDeg.toFixed(1)}°</td>`,
          `<td>${esc(unreliable ? '数值不可靠，暂不判定' : p.failed ? p.reasons.join(' / ') : '通过')}</td>`,
          `<td>`,
          `<button data-action="physics-focus" data-id="part:${esc(p.partId)}">定位</button></td></tr>`,
        ].join(''),
      )
      .join(''),
    `</tbody></table></div>`,
  ].join('');
}
