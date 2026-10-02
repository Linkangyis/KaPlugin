import type {Project,Diagnostic} from '../core/types';
import {inspectSolidIntersections,type SolidInspection} from './solid-inspection';
import {inspectConnections,type ConnectionInspection} from './connection-inspection';
import {inspectAssemblyPaths,type AssemblyPaths} from './assembly-paths';
export interface AssemblyReport {projectId:string;revision:number;status:'passed'|'failed'|'error';passed:boolean;solids:SolidInspection|null;connections:ConnectionInspection|null;paths:AssemblyPaths|null;diagnostics:Diagnostic[];elapsedMs:number}
export function assemblyError(project:Pick<Project,'id'|'revision'>,error:unknown):AssemblyReport{const e=error as {code?:string;message?:string};return {projectId:project.id,revision:project.revision,status:'error',passed:false,solids:null,connections:null,paths:null,diagnostics:[{severity:'error',code:e.code||'ASSEMBLY_INSPECTION_ERROR',message:e.message||String(error)}],elapsedMs:0};}
export function inspectAssembly(project:Project,onProgress:(ratio:number,message:string)=>void=()=>{}):AssemblyReport{
 const started=performance.now(),report:AssemblyReport={projectId:project.id,revision:project.revision,status:'passed',passed:true,solids:null,connections:null,paths:null,diagnostics:[],elapsedMs:0};
 try{
  if(!project.parts.length){report.status='failed';report.passed=false;report.diagnostics.push({severity:'error',code:'ASSEMBLY_EMPTY',message:'工程没有可检查的纸片。'});return report;}
  onProgress(.05,'检查所有纸片的实体穿插…');report.solids=inspectSolidIntersections(project,(ratio,message)=>onProgress(.05+.35*ratio,message));report.diagnostics.push(...report.solids.diagnostics);
  if(report.solids.status==='error'){report.status='error';report.passed=false;return report;}
  onProgress(.4,'核对真实连接、孔槽和完整装配关系…');report.connections=inspectConnections(project,(ratio,message)=>onProgress(.4+.25*ratio,message));report.diagnostics.push(...report.connections.diagnostics);
  if(report.diagnostics.some(d=>d.severity==='error')){report.paths={status:'skipped',diagnostics:[],blockers:[],checkedSteps:0,checkedPairs:0,elapsedMs:0,scope:'先修复实体穿插和连接问题，再检查装入路径。'};}
  else{report.paths=inspectAssemblyPaths(project,(ratio,message)=>onProgress(.65+.35*ratio,message));report.diagnostics.push(...report.paths.diagnostics);}
  report.status=report.paths?.status==='error'?'error':report.diagnostics.some(d=>d.severity==='error')?'failed':'passed';report.passed=report.status==='passed';
 }catch(error){const e=error as {code?:string;message:string};report.status='error';report.passed=false;report.diagnostics.push({severity:'error',code:e.code||'ASSEMBLY_INSPECTION_ERROR',message:e.message});}
 finally{report.elapsedMs=performance.now()-started;}
 return report;
}
