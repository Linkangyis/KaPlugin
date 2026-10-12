import type {Diagnostic,Project} from '../core/types';
import {beginExportProgress} from '../io/export-progress';
import {prepareIsolatedUnifiedMechanismRuntime} from './unified-runtime';
import {runConstructionWorker} from './check-tools';
import {inspectUnifiedMechanism,hasCompleteMechanismMaterialCertificate} from './unified-inspection';
import {runMechanismPhysicsWorker} from './physics-tools';
import {groundPhysicalCoverageProblem,groundPhysicsSourceDigest,groundPhysicsFamily,type GroundMechanismPhysicsReport} from './ground-physics-coverage';
import type {MechanismCheckReport} from './check-tools';

export interface MechanismProductionReport {
  projectId:string;revision:number;status:'passed'|'failed'|'incomplete'|'cancelled';
  sourceDigest:string;sourcePartIds:string[];diagnostics:Diagnostic[];
  checks:{mechanismId:string;requiredInputTurns:number;construction:MechanismCheckReport|null;physics:GroundMechanismPhysicsReport|null}[];
  scope:string;elapsedMs:number;cacheHit?:boolean;
}
const cache=new Map<string,MechanismProductionReport>();
export function clearMechanismProductionCache(){cache.clear();}

/** A production pass consumes a whole actual source product, original material
 * geometry and BOTH complete loaded working cycles. No short playback/pilot or
 * supported-frame report can satisfy this boundary. */
export async function checkMechanismProduction(project:Project,onProgress:(message:string)=>void=()=>{},signal?:AbortSignal):Promise<MechanismProductionReport>{
  const started=performance.now(),sourceDigest=await groundPhysicsSourceDigest(project),key=sourceDigest;
  const report:MechanismProductionReport={projectId:project.id,revision:project.revision,status:'incomplete',sourceDigest,sourcePartIds:project.parts.map(part=>part.id),diagnostics:[],checks:[],elapsedMs:0,
    scope:'完整真实板件、原始构造与运动工作域，加正反完整实际输入周期的自由机架受载及稳定性。孔轴/导轨为理想刚性居中，材料密度与地面摩擦为声明参数；不证明真实木料、胶水强度、加工误差或耐久。'};
  const finish=()=>{report.elapsedMs=performance.now()-started;return report;};
  const reject=(code:string,message:string,extra:Partial<Diagnostic>={})=>{report.diagnostics.push({severity:'error',code,message,...extra});};
  if(signal?.aborted){report.status='cancelled';reject('MECHANISM_PHYSICS_CANCELLED','机构生产检查已取消');return finish();}
  const mechanisms=project.mechanics?.mechanisms??[];
  if(mechanisms.length!==1){reject('MECHANISM_COMBINED_DYNAMICS_UNSUPPORTED','生产受载目前需要一个完整连通的机构；多个独立机架或驱动必须建立可核验的共同受载关系，不能分别通过后拼成整机通过。');return finish();}
  const mechanism=mechanisms[0],members=mechanism.bodyIds.flatMap(id=>project.mechanics!.bodies.find(body=>body.id===id)?.partIds??[]),memberSet=new Set(members);
  if(members.length!==memberSet.size||members.length!==project.parts.length||project.parts.some(part=>!memberSet.has(part.id))){reject('MECHANISM_PHYSICS_MATERIAL_COVERAGE_MISSING','受载机构必须覆盖本产品的全部真实板件，每片只能属于一个实际刚体；没有归属的板件不能在生产中忽略。',{mechanismId:mechanism.id});return finish();}
  if(groundPhysicsFamily(project,mechanism.id)==='unsupported'){reject('MECHANISM_LOAD_CHECK_UNAVAILABLE','该扩展机构的完整受载后端尚未完成；已取得的几何和设计资料不能代替自由机架的物理生产检查。',{mechanismId:mechanism.id});return finish();}
  const old=cache.get(key);
  if(old?.status==='passed'&&old.projectId===project.id&&old.revision===project.revision){onProgress('工程材料、连接及物理参数未变，复用完整机构生产检查');return {...structuredClone(old),cacheHit:true,elapsedMs:performance.now()-started};}
  const controller=new AbortController(),abort=()=>controller.abort(),task=beginExportProgress(project,'机构完整生产检查',{cancellable:true,cancelLabel:'取消机构检查',cancelMessage:'正在取消机构生产检查…'});
  signal?.addEventListener('abort',abort,{once:true});task.signal.addEventListener('abort',abort,{once:true});
  const progress=(ratio:number,message:string)=>{controller.signal.throwIfAborted();task.update(message,ratio);onProgress(message);};
  try{
    controller.signal.throwIfAborted();
    const row={mechanismId:mechanism.id,requiredInputTurns:0,construction:null as MechanismCheckReport|null,physics:null as GroundMechanismPhysicsReport|null};report.checks.push(row);
    row.construction=typeof Worker!=='undefined'?await runConstructionWorker(project,mechanism.id,controller.signal,(ratio,message)=>progress(ratio*.25,message),'full-cycle'):await inspectUnifiedMechanism(project,mechanism.id,'full-cycle',{cancelled:()=>controller.signal.aborted});
    controller.signal.throwIfAborted();
    if(row.construction.projectId!==project.id||row.construction.revision!==project.revision||row.construction.mechanismId!==mechanism.id)throw new Error('完整周期证书与实际生产源版本不一致');
    if(row.construction.status!=='passed'||!hasCompleteMechanismMaterialCertificate(row.construction)){report.status=row.construction.status==='failed'?'failed':'incomplete';reject('MECHANISM_CYCLE_UNVERIFIED','真实构造与完整材料运动范围未通过，不能进入生产。',{mechanismId:mechanism.id});report.diagnostics.push(...row.construction.diagnostics);return finish();}
    const runtime=await prepareIsolatedUnifiedMechanismRuntime(project,mechanism.id);
    try{row.requiredInputTurns=Number(runtime.reset().fullPoseRepeatInputTurns);}finally{runtime.dispose();}
    if(!Number.isFinite(row.requiredInputTurns)||row.requiredInputTurns<=0)throw new Error('生产受载没有可验证的完整输入周期');
    const request={mode:'free-ground' as const,driveReaction:'frame' as const,direction:'both' as const,minimumInputTurns:row.requiredInputTurns};
    const physical=typeof Worker!=='undefined'?await runMechanismPhysicsWorker(project,mechanism.id,request,controller.signal,(ratio,message)=>progress(.25+.75*ratio,message)):await (await import('./floating-physics-report')).inspectGroundMechanismDynamics(project,mechanism.id,{...request,signal:controller.signal,onProgress:(ratio,message)=>progress(.25+.75*ratio,message)});
    controller.signal.throwIfAborted();
    if(physical.model!=='ideal-free-ground-board-mechanism-boundary-contact')throw new Error('生产受载返回了错误的支撑模型');row.physics=physical;
    if(physical.sourceDigest!==sourceDigest||await groundPhysicsSourceDigest(project)!==sourceDigest)throw new Error('生产受载源轮廓、板材、连接或参数已改变');
    const problem=groundPhysicalCoverageProblem(physical,project,request);
    if(physical.status!=='passed'||physical.freeWorldFrameSupport!=='validated-declared-model'||problem){report.status=physical.status==='failed'?'failed':physical.status==='cancelled'?'cancelled':'incomplete';reject('MECHANISM_PRODUCTION_PHYSICS_UNVERIFIED',physical.reason??problem??'完整自由机架受载尚未通过',{mechanismId:mechanism.id});return finish();}
    progress(1,'完整机构材料、正反受载与稳定性通过');report.status='passed';finish();cache.set(key,structuredClone(report));while(cache.size>4)cache.delete(cache.keys().next().value!);return report;
  }catch(error){report.status=controller.signal.aborted?'cancelled':'incomplete';reject(controller.signal.aborted?'MECHANISM_PHYSICS_CANCELLED':'MECHANISM_PRODUCTION_CHECK_INCOMPLETE',controller.signal.aborted?'机构生产检查已取消，缺失覆盖不能算通过':error instanceof Error?error.message:String(error));return finish();}
  finally{signal?.removeEventListener('abort',abort);task.signal.removeEventListener('abort',abort);task.finish();}
}
