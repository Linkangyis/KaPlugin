import type {Diagnostic,Project} from '../core/types';
import type {AssemblyReport} from '../manufacturing/assembly-inspection';
import type {ProductionCheck} from '../manufacturing/preflight';
import type {PhysicsReport} from '../physics/types';
import {physicsReportHTML} from './physics-panel';
import {subscribeAssemblyActivity,cancelAssemblyChecks,type AssemblyActivity} from '../manufacturing/assembly-check';
import './preflight-panel.css';
export interface PreflightView {projectId:string;revision:number;valid:boolean;diagnostics:Diagnostic[];checks?:ProductionCheck[];assembly?:AssemblyReport|null;physics?:PhysicsReport|null;physicsSkippedReason?:string}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function preflightPanelHTML(report:PreflightView){
 const physicsKeys=new Set(report.physics?.diagnostics.map(d=>d.code+d.message)),issues=report.diagnostics.map((d,index)=>({d,index})).filter(({d})=>!physicsKeys.has(d.code+d.message)),errors=issues.filter(({d})=>d.severity==='error'),warnings=issues.filter(({d})=>d.severity==='warning');
 const checks=report.checks||[{id:'assembly',name:'实体、连接与装配路径',status:report.valid?'passed':'failed'} as ProductionCheck],names={passed:'通过',warning:'需确认',failed:'不通过',skipped:'未检查'};
 const item=({d,index}:{d:Diagnostic;index:number})=>`<div class="diagnostic ${d.severity}"><div class="preflight-issue-heading"><b>${esc(d.code)}</b>${d.partId||d.relatedPartId||d.jointId||d.stepId||d.moduleId||d.code==='ASSEMBLY_DISCONNECTED'?`<button data-action="preflight-focus" data-id="${index}">定位相关片件</button>`:''}</div><p>${esc(d.message)}</p></div>`;
 return `<section class="preflight-report" data-production-report-project="${esc(report.projectId)}" data-production-report-revision="${report.revision}"><div class="physics-result-title ${report.valid?'passed':'failed'}"><b>${report.valid?'预检通过':'预检未通过'}</b><span>${report.diagnostics.filter(d=>d.severity==='error').length} 个错误 · ${report.diagnostics.filter(d=>d.severity==='warning').length} 个提示</span></div><p class="preflight-stale" hidden>工程已改变，此报告已过期，请重新检查。</p><div class="preflight-checks">${checks.map(c=>`<div class="preflight-check ${c.status}" title="${esc(c.detail||'')}"><span>${esc(c.name)}</span><b>${names[c.status]}</b></div>`).join('')}</div>${report.physicsSkippedReason?`<p class="preflight-note">${esc(report.physicsSkippedReason)}</p>`:''}${errors.map(item).join('')}${warnings.length?`<details class="preflight-warnings" ${errors.length?'':'open'}><summary>需要确认的提示 ${warnings.length}</summary>${warnings.map(item).join('')}</details>`:''}${report.assembly?.paths?`<p class="preflight-note">${esc(report.assembly.paths.scope)}</p>`:''}${report.physics?physicsReportHTML(report.physics):''}</section>`;
}
export function preflightPartIds(report:PreflightView,index:number,project:Project){
 const d=report.diagnostics[index];if(!d)return [];const ids=[d.partId,d.relatedPartId].filter((id):id is string=>!!id);
 if(d.jointId){const joint=project.joints.find(j=>j.id===d.jointId);if(joint)ids.push(joint.partA,joint.partB);}if(!ids.length&&d.stepId)ids.push(...(project.steps.find(s=>s.id===d.stepId)?.partIds||[]));if(!ids.length&&d.moduleId)ids.push(...(project.modules.find(m=>m.id===d.moduleId)?.partIds||[]));if(d.code==='ASSEMBLY_DISCONNECTED')ids.push(...(report.assembly?.connections?.connectedComponents.flat()||[]));
 return [...new Set(ids)].filter(id=>project.parts.some(p=>p.id===id));
}
export function mountAssemblyProgress(){
 const panel=document.createElement('section');panel.className='physics-progress assembly-progress';panel.hidden=true;panel.innerHTML='<div><b>结构与装配检查</b><button type="button" data-cancel-assembly>取消计算</button></div><p class="physics-progress-project"></p><progress max="1" value="0"></progress><p class="physics-progress-message" role="status"></p><small></small>';document.body.append(panel);
 let current:AssemblyActivity|undefined,timer:ReturnType<typeof setInterval>|undefined;const tick=()=>{if(current)panel.querySelector('small')!.textContent=`已用时 ${((performance.now()-current.startedAt)/1000).toFixed(1)} 秒 · 含隐藏和锁定纸片`;} ;panel.querySelector('button')!.onclick=cancelAssemblyChecks;
 subscribeAssemblyActivity(jobs=>{current=jobs[0];panel.hidden=!current;if(!current){clearInterval(timer);timer=undefined;return;}panel.querySelector('.physics-progress-project')!.textContent=current.name;panel.querySelector('progress')!.value=current.ratio;panel.querySelector('.physics-progress-message')!.textContent=current.message;tick();if(!timer)timer=setInterval(tick,100);});
}
