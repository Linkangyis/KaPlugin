import type {Diagnostic,Project} from '../core/types';
import {validateProject} from '../core/validation';
import {productionPreflight} from './model';
import {inspectReadiness,type ReadinessReport} from './readiness-inspection';
import {checkAssembly} from './assembly-check';
import type {AssemblyReport} from './assembly-inspection';
import {checkPhysics} from '../physics/check';
import type {PhysicsReport} from '../physics/types';
export interface ProductionCheck {id:string;name:string;status:'passed'|'warning'|'failed'|'skipped';detail?:string}
export interface ProductionReport {projectId:string;revision:number;valid:boolean;checks:ProductionCheck[];diagnostics:Diagnostic[];assembly:AssemblyReport|null;readiness:ReadinessReport|null;imageDecoding:Array<{assetId:string;status:'passed'|'failed'|'skipped'}>;physics:PhysicsReport|null;elapsedMs:number;physicsSkippedReason?:string}
const grade=(issues:Diagnostic[]):ProductionCheck['status']=>issues.some(d=>d.severity==='error')?'failed':issues.some(d=>d.severity==='warning')?'warning':'passed';
const unique=(issues:Diagnostic[])=>issues.filter((d,i)=>issues.findIndex(o=>o.code===d.code&&o.partId===d.partId&&o.relatedPartId===d.relatedPartId&&o.jointId===d.jointId&&o.stepId===d.stepId&&o.message===d.message)===i);
async function decodePrintAssets(project:Project,readiness:ReadinessReport){
 const issues:Diagnostic[]=[],results:ProductionReport['imageDecoding']=[];
 for(const item of readiness.assetInspections){
  if(item.status==='invalid'){results.push({assetId:item.assetId,status:'failed'});continue;}const asset=project.assets.find(a=>a.id===item.assetId);if(!asset)continue;const partId=readiness.printFaces.find(f=>f.assetId===item.assetId)?.partId;
  if(typeof createImageBitmap==='undefined'){results.push({assetId:item.assetId,status:'skipped'});issues.push({severity:'warning',code:'PRINT_DECODE_UNVERIFIED',partId,message:`${item.name} 当前环境未执行像素解码；正式浏览器生产导出时还需实际解码。`});continue;}
  if((item.width||0)*(item.height||0)>100_000_000){results.push({assetId:item.assetId,status:'failed'});issues.push({severity:'error',code:'PRINT_IMAGE_PIXEL_LIMIT',partId,message:`${item.name} 超过当前1亿像素解码上限，请先缩小源图再导入。`});continue;}
  try{const binary=atob(asset.dataUrl.split(',')[1]),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0)),image=await createImageBitmap(new Blob([bytes],{type:asset.mime}));image.close();results.push({assetId:item.assetId,status:'passed'});}
  catch{results.push({assetId:item.assetId,status:'failed'});issues.push({severity:'error',code:'PRINT_ASSET_DECODE_FAILED',partId,message:`${item.name} 无法解码为实际印刷像素，请重新导入有效图像。`});}
 }
 return {issues,results};
}
export async function inspectProduction(project:Project,onProgress:(text:string)=>void=()=>{},extraDiagnostics:Diagnostic[]=[]):Promise<ProductionReport>{
 const started=performance.now(),report:ProductionReport={projectId:project.id,revision:project.revision,valid:false,checks:[],diagnostics:[],assembly:null,readiness:null,imageDecoding:[],physics:null,elapsedMs:0};
 const domain=validateProject(project).filter(d=>d.code!=='JOINT_ALIGNMENT');report.checks.push({id:'domain',name:'工程数据与轮廓',status:grade(domain)});report.diagnostics.push(...domain);
 if(domain.some(d=>d.severity==='error')){report.physicsSkippedReason='工程数据无效，后续检查未执行';report.elapsedMs=performance.now()-started;return report;}
 onProgress('检查制造、编号、说明书和印刷资源…');
 const manufacturing=productionPreflight(project,project.layout,false).filter(d=>d.code!=='PART_WITHOUT_STEP'),readiness=inspectReadiness(project);report.readiness=readiness;
 const decoded=await decodePrintAssets(project,readiness);report.imageDecoding=decoded.results;const readyIssues=[...readiness.diagnostics,...decoded.issues];report.checks.push({id:'manufacturing',name:'工艺、板材、刀线与拼板',status:grade([...manufacturing,...extraDiagnostics])},{id:'readiness',name:'编号、装配覆盖与印刷质量',status:grade(readyIssues)});report.diagnostics.push(...manufacturing,...extraDiagnostics,...readyIssues);
 report.assembly=await checkAssembly(project,onProgress);const a=report.assembly;report.diagnostics.push(...a.diagnostics);
 report.checks.push({id:'solids',name:'全部片件实体穿模',status:a.solids?.status==='passed'?'passed':a.solids?'failed':'skipped',detail:a.solids?`${a.solids.pairs.length} 对穿插，含胶接组内部`:'未完成'},{id:'connections',name:'真实连接与孔槽匹配',status:a.connections?grade(a.connections.diagnostics):'skipped',detail:a.connections?`${a.connections.validJoints.length} 个有效连接 / ${a.connections.connectedComponents.length} 个连通组件`:'未完成'},{id:'paths',name:'装配顺序与连续装入路径',status:a.paths?.status==='passed'?'passed':a.paths?.status==='skipped'||!a.paths?'skipped':'failed',detail:a.paths?.scope});
 if(report.diagnostics.some(d=>d.severity==='error')){report.physicsSkippedReason='先修复结构、制造或装配错误，再进行重力检查；未用胶接掩盖穿模。';report.checks.push({id:'physics',name:'重力稳定性',status:'skipped',detail:report.physicsSkippedReason});}
 else{report.physics=await checkPhysics(project,{onProgress:p=>onProgress(p.message)});report.diagnostics.push(...report.physics.diagnostics);report.checks.push({id:'physics',name:'重力稳定性',status:report.physics.passed?'passed':'failed'});}
 report.diagnostics=unique(report.diagnostics);report.valid=!report.diagnostics.some(d=>d.severity==='error')&&!!report.physics?.passed;report.elapsedMs=performance.now()-started;return report;
}
