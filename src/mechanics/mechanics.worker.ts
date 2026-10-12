/// <reference lib="webworker" />
import {inspectMechanismConstruction} from './inspection';
import {inspectMechanismMotion} from './motion-inspection';
import type {MechanismCheckReport} from './check-tools';
const context=self as unknown as DedicatedWorkerGlobalScope;
context.onmessage=async event=>{
  try{const {project,mechanismId,stage}=event.data;const report:MechanismCheckReport=await inspectMechanismConstruction(project,mechanismId,{onProgress:(ratio,message)=>context.postMessage({type:'progress',ratio:stage==='construction'?ratio:.45*ratio,message})});if(stage!=='construction'&&report.status==='passed'){report.motion=await inspectMechanismMotion(project,mechanismId,{direction:'both',onProgress:(ratio,message)=>context.postMessage({type:'progress',ratio:.45+.55*ratio,message})});if(report.motion.status!=='passed'||!report.motion.completeCycleCertified){report.status=report.motion.status==='failed'?'failed':'incomplete';const pair=report.motion.pairs.find(p=>p.witness);report.diagnostics.push({severity:'error',code:'MECHANISM_CYCLE_'+report.motion.status.toUpperCase(),message:report.motion.reason||'完整周期材料证明未通过',partId:pair?.partIds[0],relatedPartId:pair?.partIds[1]});}report.elapsedMs+=report.motion.elapsedMs;}context.postMessage({type:'result',report});}
  catch(e:any){context.postMessage({type:'error',code:e.code,message:e.message||String(e)});}
};
