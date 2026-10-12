import type {Project,ToolDefinition} from '../core/types';
import {EditorError} from '../core/types';
import type {EditorEngine} from '../core/engine';
import type {MechanismLoadedDynamicsOptions} from './planar-train-physics';
import {beginExportProgress} from '../io/export-progress';
import type {PublicMechanismPhysicsReport} from './physics-report';
export {publicMechanismPhysicsReport} from './physics-report';
export type {PublicMechanismPhysicsReport} from './physics-report';

const id={type:'string',minLength:1},positive={type:'number',exclusiveMinimum:0};
const define=(name:string,description:string,properties:Record<string,unknown>={},required:string[]=[]):ToolDefinition=>({name,description,inputSchema:{type:'object',properties:{projectId:id,expectedRevision:{type:'integer',minimum:0},...properties},required:['projectId',...required],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}});
export const MECHANISM_PHYSICS_TOOLS:ToolDefinition[]=[
  define('kap_mechanism_physics_check','独立Worker执行真实板件受载接触，当前mode=supported-frame：仅理想支撑机架与轴副，全部真实转子及连杆/滑块质量、惯量和重力参与；只驱动输入，输出由真实齿面传力，无强迫齿比或自动精度重算。每接受步检查材料、连续轨迹和能量。默认正反完整重复周期，durationSec无60s上限；minimumInputTurns可明确覆盖圈数。此模式不证明自由机架/地面摩擦或材料强度，passed不能作为生产放行。默认background=true返回jobId，用status/cancel；report不返回整套轮廓或贴图。',{mechanismId:id,mode:{type:'string',enum:['supported-frame']},direction:{type:'string',enum:['forward','reverse','both']},durationSec:positive,minimumInputTurns:positive,background:{type:'boolean'}},['mechanismId']),
  define('kap_mechanism_physics_status','读取指定或最新受载任务的模式、源版本、stale、进度与限定范围结果。includeReport=true保留接触/轨迹/能量账本和来源板件ID，省略材料轮廓与贴图。',{jobId:id,includeReport:{type:'boolean'}}),
  define('kap_mechanism_physics_cancel','终止指定或最新受载Worker，无需等待普通命令；取消不算通过、不改真实工程，已有完整结果仍保留。',{jobId:id})
];
export type MechanismPhysicsRequest=Pick<MechanismLoadedDynamicsOptions,'direction'|'durationSec'|'minimumInputTurns'>;
export type MechanismPhysicsRunner=(project:Project,mechanismId:string,request:MechanismPhysicsRequest,signal:AbortSignal,onProgress:(ratio:number,message:string)=>void)=>Promise<PublicMechanismPhysicsReport>;
export const runMechanismPhysicsWorker:MechanismPhysicsRunner=(project,mechanismId,request,signal,onProgress)=>{
  if(signal.aborted)return Promise.reject(new EditorError('MECHANISM_PHYSICS_CANCELLED','受载检查已取消'));
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./physics.worker.ts',import.meta.url),{type:'module'});let settled=false;
    const finish=(error?:unknown,report?:PublicMechanismPhysicsReport)=>{if(settled)return;settled=true;signal.removeEventListener('abort',abort);worker.terminate();if(error)reject(error);else resolve(report!);};
    const abort=()=>finish(new EditorError('MECHANISM_PHYSICS_CANCELLED','受载检查已取消'));
    signal.addEventListener('abort',abort,{once:true});worker.onerror=event=>finish(new EditorError('MECHANISM_PHYSICS_WORKER_FAILED',event.message||'受载Worker失败'));worker.onmessageerror=()=>finish(new EditorError('MECHANISM_PHYSICS_WORKER_FAILED','受载结果无法读取'));
    worker.onmessage=event=>{try{const m=event.data;if(m.type==='progress')onProgress(m.ratio,m.message);else if(m.type==='result')finish(undefined,m.report);else if(m.type==='error')finish(new EditorError(m.code||'MECHANISM_PHYSICS_FAILED',m.message));}catch(error){finish(error);}};
    try{worker.postMessage({project,mechanismId,request});}catch(error){finish(error);}
  });
};
type Job={jobId:string;projectId:string;revision:number;mechanismId:string;mode:'supported-frame';status:'running'|'completed'|'failed'|'cancelled';progress:number;message:string;startedAt:number;endedAt?:number;report?:PublicMechanismPhysicsReport;error?:{code:string;message:string};controller:AbortController;work?:Promise<void>};
export function createMechanismPhysicsService(engine:EditorEngine,progress:(message:string)=>void=()=>{},runner:MechanismPhysicsRunner=runMechanismPhysicsWorker){
  const jobs=new Map<string,Job>();
  const state=(j:Job,include=false)=>({jobId:j.jobId,projectId:j.projectId,sourceRevision:j.revision,mechanismId:j.mechanismId,mode:j.mode,status:j.status,progress:j.progress,message:j.message,elapsedMs:Math.max(0,(j.endedAt??performance.now())-j.startedAt),stale:!engine.hasProject(j.projectId)||engine.getProjectRevision(j.projectId)!==j.revision,...(j.error?{error:j.error}:{}),...(j.report?{result:{status:j.report.status,model:j.report.model,freeWorldFrameSupport:j.report.freeWorldFrameSupport,materialStrength:j.report.materialStrength,directions:j.report.directions.map(d=>({direction:d.direction,inputTurns:d.physical.inputTurns,steps:d.physical.steps,trajectoryCertification:d.physical.trajectoryCertification,problem:d.physical.problem}))},...(include?{report:j.report}:{})}:{})});
  const find=(args:Record<string,any>)=>{const j=args.jobId?jobs.get(args.jobId):[...jobs.values()].reverse().find(j=>j.projectId===args.projectId);if(!j||j.projectId!==args.projectId)throw new EditorError('NOT_FOUND','没有对应受载任务');return j;};
  async function execute(name:string,args:Record<string,any>){
    if(name==='kap_mechanism_physics_status')return state(find(args),args.includeReport===true);
    if(name==='kap_mechanism_physics_cancel'){const j=find(args);if(j.status==='running')j.controller.abort();await j.work;return state(j,true);}
    if(name!=='kap_mechanism_physics_check')throw new EditorError('UNKNOWN_TOOL',name);
    const p=engine.getGeometryProject(args.projectId);
    if(args.expectedRevision!==undefined&&args.expectedRevision!==p.revision)throw new EditorError('REVISION_CONFLICT','工程已改变，请重新读取后检查');
    if(!p.mechanics?.mechanisms.some(m=>m.id===args.mechanismId))throw new EditorError('NOT_FOUND','机构不存在');
    if([...jobs.values()].some(j=>j.status==='running'))throw new EditorError('MECHANISM_PHYSICS_BUSY','已有受载任务，请等待完成或取消');
    const controller=new AbortController(),task=beginExportProgress(p,'受限机架受载检查',{cancellable:true,cancelLabel:'取消受载检查',cancelMessage:'正在取消受载检查…',initialMessage:'准备实际材料与输入条件…'});
    const j:Job={jobId:crypto.randomUUID(),projectId:p.id,revision:p.revision,mechanismId:args.mechanismId,mode:'supported-frame',status:'running',progress:0,message:'准备实际材料与输入条件…',startedAt:performance.now(),controller};jobs.set(j.jobId,j);
    const abort=()=>controller.abort();task.signal.addEventListener('abort',abort,{once:true});
    j.work=(async()=>{try{await new Promise<void>(r=>setTimeout(r,0));controller.signal.throwIfAborted();const request={direction:args.direction,durationSec:args.durationSec,minimumInputTurns:args.minimumInputTurns};j.report=await runner(p,j.mechanismId,request,controller.signal,(ratio,message)=>{if(controller.signal.aborted)return;j.progress=ratio;j.message=message;task.update(message,ratio);progress(message);});controller.signal.throwIfAborted();
      if(j.report.projectId!==p.id||j.report.revision!==p.revision||j.report.mechanismId!==j.mechanismId)throw new EditorError('MECHANISM_PHYSICS_SOURCE_MISMATCH','受载报告与实际源快照不一致');
      if(j.report.status==='passed'){
        const expected=args.direction==='forward'?['forward']:args.direction==='reverse'?['reverse']:['forward','reverse'],actual=j.report.directions.map(d=>d.direction),sameIds=(a:string[],b:string[])=>a.length===new Set(a).size&&new Set(a).size===new Set(b).size&&b.every(id=>a.includes(id));
        const mechanism=p.mechanics!.mechanisms.find(m=>m.id===j.mechanismId)!,partIds=mechanism.bodyIds.flatMap(id=>p.mechanics!.bodies.find(b=>b.id===id)!.partIds);
        if(actual.length!==expected.length||new Set(actual).size!==actual.length||expected.some(d=>!actual.includes(d as 'forward'|'reverse'))||j.report.directions.some(d=>d.physical.status!=='passed'||d.physical.trajectoryCertification!=='complete'||Math.abs(d.physical.inputTurns)<Math.max(d.physical.requiredInputTurns,args.minimumInputTurns??0)))throw new EditorError('MECHANISM_PHYSICS_COVERAGE_MISSING','受载結果没有覆盖请求方向、完整轨迹及要求圈数，不能算通过');
        if(j.report.unsupportedBodyIds.length||!sameIds(j.report.sourcePartIds,partIds)||j.report.directions.some(d=>!sameIds([...j.report!.supportedFramePartIds,...d.physical.partIds.flat(),...d.physical.loadBodies.flatMap(l=>[...l.rodMass.partIds,...l.sliderMass.partIds])],partIds)))throw new EditorError('MECHANISM_PHYSICS_MATERIAL_COVERAGE_MISSING','实际质量与机架清单未覆盖全部真实板件，不能省略构件后算通过');
      }
      j.status='completed';j.progress=1;j.message=j.report.status==='passed'?'受限机架受载通过；自由机架与生产尚未放行':'受载检查未通过或尚未完成';
    }catch(error:any){j.status=controller.signal.aborted?'cancelled':'failed';j.error={code:controller.signal.aborted?'MECHANISM_PHYSICS_CANCELLED':error.code||'MECHANISM_PHYSICS_FAILED',message:controller.signal.aborted?'受载检查已取消':error.message||String(error)};j.message=j.error.message;if(j.error.code==='MECHANISM_PHYSICS_SOURCE_MISMATCH')j.report=undefined;else if(j.report?.status==='passed')j.report={...j.report,status:controller.signal.aborted?'cancelled':'incomplete',reason:j.error.message};}finally{j.endedAt=performance.now();task.signal.removeEventListener('abort',abort);task.finish();const ended=[...jobs.values()].filter(j=>j.endedAt!==undefined);for(const old of ended.slice(0,Math.max(0,ended.length-12)))jobs.delete(old.jobId);}})();
    if(args.background===false){await j.work;return state(j,true);}return state(j);
  }
  return{execute,dispose(){for(const j of jobs.values())if(j.status==='running')j.controller.abort();}};
}
