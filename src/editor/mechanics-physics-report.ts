import type {Project} from '../core/types';
import type {PublicMechanismPhysicsReport} from '../mechanics/physics-report';
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const labels={passed:'已通过',failed:'未通过',incomplete:'尚未完成',cancelled:'已取消'};
/** The title and scope deliberately retain the supported-frame limitation. */
export function mechanismPhysicsHTML(report:PublicMechanismPhysicsReport,project?:Project){
  const name=(ids:string[])=>ids.map(id=>project?.parts.find(p=>p.id===id)?.code??id).join('、');
  const focus=(ids:string[])=>ids.length?`<button data-mechanism-focus="${esc(JSON.stringify([...new Set(ids)]))}" data-project="${esc(report.projectId)}">定位板件</button>`:'';
  return `<section class="mechanics-report" data-mechanism-report-project="${esc(report.projectId)}" data-revision="${report.revision}">
    <h2>受限机架受载 ${labels[report.status]}</h2><p>源版本 ${report.revision} · ${report.sourcePartIds.length} 片实际板件 · ${(report.elapsedMs/1000).toFixed(2)} 秒计算</p>
    <p class="mc-warnings">机架采用理想外部支撑，轴孔及销副居中，摩擦为零。自由机架与地面受载、材料及胶水强度尚未证明；此结果不能作为生产放行。</p>
    <p class="mechanics-stale mc-warnings" hidden>工程已改变，此报告不能用于当前版本。</p>
    ${report.reason?`<article class="diagnostic error"><p>${esc(report.reason)}</p>${focus(report.sourcePartIds)}</article>`:''}
    <table class="mc-graph-table"><thead><tr><th>方向 / 覆盖</th><th>材料与轨迹</th><th>校正 / 能量</th><th>结果</th></tr></thead><tbody>${report.directions.map(d=>{
      const p=d.physical;return`<tr><td>${d.direction==='forward'?'正向':'反向'} · ${Math.abs(p.inputTurns).toFixed(3)} 圈<br>${p.simulatedSeconds.toFixed(3)} s · ${p.steps} 步</td><td>${p.trajectoryCertification==='complete'?'连续轨迹完整':'轨迹未完成'}<br>最大接受穿透 ${p.maximumAcceptedOverlapDepthMm.toFixed(5)} mm</td><td>最大校正 ${p.maximumCorrectionMm.toFixed(5)} mm<br>接受增能 ${(p.relativeAcceptedProjectionEnergyAdded*100).toFixed(5)}%</td><td>${labels[p.status]}${p.problem?`<p>${esc(p.problem.code)}<br>${esc(p.problem.message)}<br>${p.problem.timeSec.toFixed(5)} s</p>${focus(p.partIds.flat())}`:''}</td></tr>`;
    }).join('')}</tbody></table>
    ${report.preparation?`<details class="mc-details"><summary>实际质量与板件来源</summary>${report.preparation.rotorPartIds.map(ids=>`<p>${esc(name(ids))} ${focus(ids)}</p>`).join('')}${report.preparation.loadPartIds.map(ids=>`<p>连杆 / 滑块：${esc(name(ids))} ${focus(ids)}</p>`).join('')}<p>机架：${esc(name(report.supportedFramePartIds))}</p></details>`:''}
  </section>`;
}
