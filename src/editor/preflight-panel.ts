import type {Diagnostic,Project} from '../core/types';
import type {AssemblyReport} from '../manufacturing/assembly-inspection';
import type {ProductionCheck} from '../manufacturing/preflight';
import type {PhysicsReport} from '../physics/types';
import {physicsReportHTML} from './physics-panel';
import {solidInspectionSummary} from '../manufacturing/solid-inspection';
import type {MechanismProductionReport} from '../mechanics/production-check';
import {mechanismPhysicsHTML} from './mechanics-physics-report';
export {mountTaskProgress as mountAssemblyProgress} from './task-progress';
import './preflight-panel.css';
export interface PreflightView {projectId:string;revision:number;valid:boolean;diagnostics:Diagnostic[];checks?:ProductionCheck[];assembly?:AssemblyReport|null;physics?:PhysicsReport|null;mechanismPhysics?:MechanismProductionReport;physicsSkippedReason?:string}
const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function preflightPanelHTML(report:PreflightView){
 const physicsKeys=new Set(report.physics?.diagnostics.map(d=>d.code+d.message)),issues=report.diagnostics.map((d,index)=>({d,index})).filter(({d})=>!physicsKeys.has(d.code+d.message)),errors=issues.filter(({d})=>d.severity==='error'),warnings=issues.filter(({d})=>d.severity==='warning');
 const checks=report.checks||[{id:'assembly',name:'实体、连接与装配路径',status:report.valid?'passed':'failed'} as ProductionCheck],names={passed:'通过',warning:'需确认',failed:'不通过',skipped:'未检查'};
 const item=({d,index}:{d:Diagnostic;index:number})=>`<div class="diagnostic ${d.severity}"><div class="preflight-issue-heading"><b>${esc(d.code)}</b>${d.partId||d.relatedPartId||d.jointId||d.stepId||d.moduleId||d.mechanismId||d.code==='ASSEMBLY_DISCONNECTED'||d.code==='SOLID_INTERSECTION_SUMMARY'?`<button data-action="preflight-focus" data-id="${index}">定位相关片件</button>`:''}</div><p>${esc(d.message)}</p></div>`;
 return `<section class="preflight-report" data-production-report-project="${esc(report.projectId)}" data-production-report-revision="${report.revision}"><div class="physics-result-title ${report.valid?'passed':'failed'}"><b>${report.valid?'预检通过':'预检未通过'}</b><span>${report.diagnostics.filter(d=>d.severity==='error').length} 条错误诊断 · ${report.diagnostics.filter(d=>d.severity==='warning').length} 个提示</span></div><p class="preflight-stale" hidden>工程已改变，此报告已过期，请重新检查。</p><div class="preflight-checks">${checks.map(c=>`<div class="preflight-check ${c.status}" title="${esc(c.detail||'')}"><span>${esc(c.name)}</span><b>${names[c.status]}</b></div>`).join('')}</div>${report.assembly?.solids?`<p class="preflight-note">${esc(solidInspectionSummary(report.assembly.solids))}</p>`:''}${report.physicsSkippedReason?`<p class="preflight-note">${esc(report.physicsSkippedReason)}</p>`:''}${errors.map(item).join('')}${warnings.length?`<details class="preflight-warnings" ${errors.length?'':'open'}><summary>需要确认的提示 ${warnings.length}</summary>${warnings.map(item).join('')}</details>`:''}${report.assembly?.paths?`<p class="preflight-note">${esc(report.assembly.paths.scope)}</p>`:''}${report.physics?physicsReportHTML(report.physics):''}${report.mechanismPhysics?.checks.map(item=>item.physics?mechanismPhysicsHTML(item.physics):'').join('')??''}</section>`;
}
export function preflightPartIds(report:PreflightView,index:number,project:Project){
 const d=report.diagnostics[index];if(!d)return [];const ids=[d.partId,d.relatedPartId].filter((id):id is string=>!!id);
 if(d.jointId){const joint=project.joints.find(j=>j.id===d.jointId);if(joint)ids.push(joint.partA,joint.partB);}if(!ids.length&&d.stepId)ids.push(...(project.steps.find(s=>s.id===d.stepId)?.partIds||[]));if(!ids.length&&d.moduleId)ids.push(...(project.modules.find(m=>m.id===d.moduleId)?.partIds||[]));if(d.code==='ASSEMBLY_DISCONNECTED')ids.push(...(report.assembly?.connections?.connectedComponents.flat()||[]));
 if(d.code==='SOLID_INTERSECTION_SUMMARY')ids.push(...(report.assembly?.solids?.affectedPartIds||[]));
 if(!ids.length&&d.mechanismId){const mechanism=project.mechanics?.mechanisms.find(m=>m.id===d.mechanismId);if(mechanism)ids.push(...mechanism.bodyIds.flatMap(id=>project.mechanics!.bodies.find(body=>body.id===id)?.partIds??[]));}
 const existing=new Set(project.parts.map(p=>p.id));return [...new Set(ids)].filter(id=>existing.has(id));
}
