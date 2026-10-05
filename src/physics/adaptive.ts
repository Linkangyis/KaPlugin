import {physicsError,type PhysicsInput,type PhysicsReport,type PhysicsProgress,type PhysicsConvergence,type PhysicsPrecisionAttempt,type PhysicsPrecisionLevel} from './types';
import {PRECISION_LEVELS,precisionLabel,precisionMetrics} from './precision';

type Runner=(input:PhysicsInput,signal:AbortSignal,progress:(value:PhysicsProgress)=>void)=>Promise<PhysicsReport>;
const reliable=(report:PhysicsReport)=>report.status!=='error'&&report.contactQuality?.status==='passed';
export function comparePrecisionResults(a:PhysicsReport,b:PhysicsReport):PhysicsConvergence{
 const s=b.settings,result:PhysicsConvergence={consistent:false,classificationMatches:reliable(a)&&reliable(b)&&a.status===b.status&&a.parts.length===b.parts.length,maxDisplacementDeltaMm:0,maxDropDeltaMm:0,maxRotationDeltaDeg:0,displacementToleranceMm:Math.max(.05,s.displacementThresholdMm*.1),dropToleranceMm:Math.max(.05,s.dropThresholdMm*.1),rotationToleranceDeg:Math.max(.25,s.rotationThresholdDeg*.1)},previous=new Map(a.parts.map(p=>[p.partId,p]));
 for(const part of b.parts){const old=previous.get(part.partId);if(!old){result.classificationMatches=false;continue;}
  if(old.failed!==part.failed||old.reasons.join('|')!==part.reasons.join('|'))result.classificationMatches=false;
  result.maxDisplacementDeltaMm=Math.max(result.maxDisplacementDeltaMm,Math.abs(old.maxDisplacementMm-part.maxDisplacementMm));
  result.maxDropDeltaMm=Math.max(result.maxDropDeltaMm,Math.abs(old.maxDropMm-part.maxDropMm));
  result.maxRotationDeltaDeg=Math.max(result.maxRotationDeltaDeg,Math.abs(old.maxRotationDeg-part.maxRotationDeg));
 }
 result.consistent=result.classificationMatches&&result.maxDisplacementDeltaMm<=result.displacementToleranceMm&&result.maxDropDeltaMm<=result.dropToleranceMm&&result.maxRotationDeltaDeg<=result.rotationToleranceDeg;return result;
}
function trigger(report:PhysicsReport):NonNullable<PhysicsReport['adaptivePrecision']>['trigger']{
 if(report.error?.code==='PHYSICS_CONTACT_QUALITY_ERROR')return 'contact-quality';
 if(report.status==='failed')return 'movement';
 if(reliable(report)&&report.parts.some(p=>p.maxDisplacementMm>=report.settings.displacementThresholdMm*.9||p.maxDropMm>=report.settings.dropThresholdMm*.9||p.maxRotationDeg>=report.settings.rotationThresholdDeg*.9))return 'near-threshold';
 return 'none';
}
/** Every attempt starts from the same authored scene. No best-of-N selection or relaxed thresholds. */
export async function runAdaptivePhysics(input:PhysicsInput,run:Runner,signal:AbortSignal,progress:(p:PhysicsProgress)=>void):Promise<PhysicsReport>{
 const start=performance.now(),metrics=precisionMetrics(input),levels:PhysicsPrecisionLevel[]=PRECISION_LEVELS.slice(0,Math.max(2,PRECISION_LEVELS.indexOf(metrics.recommendedLevel)+1)),attempts:PhysicsPrecisionAttempt[]=[];
 let report:PhysicsReport|undefined,previous:PhysicsReport|undefined,reason:NonNullable<PhysicsReport['adaptivePrecision']>['trigger']='none',outcome:NonNullable<PhysicsReport['adaptivePrecision']>['outcome']='interrupted',comparison:PhysicsConvergence|undefined;
 for(let index=0;index<levels.length;index++){
  if(signal.aborted){report=physicsError(input,{code:'PHYSICS_CANCELLED',message:'物理检查已取消，未完成精度复核'});break;}
  const level=levels[index],prefix=`精度检查 ${index+1}/${levels.length} · ${precisionLabel(level)}`;
  progress({phase:'initializing',ratio:index/levels.length,message:index?`${prefix}：从原始姿态重新计算并复核结果…`:`${prefix}${metrics.reasons.length?'：'+metrics.reasons.join('；'):''}`,elapsedMs:performance.now()-start});
  if(signal.aborted){report=physicsError(input,{code:'PHYSICS_CANCELLED',message:'物理检查已取消，未开始下一档计算'});break;}
  report=await run({...input,precision:level},signal,p=>progress({...p,ratio:(index+Math.max(0,Math.min(1,p.ratio)))/levels.length,message:`${prefix} · ${p.message}`,elapsedMs:performance.now()-start}));
  attempts.push({level,status:report.status,contactQuality:report.contactQuality?.status??'not-checked',elapsedMs:report.elapsedMs,errorCode:report.error?.code,maxDisplacementMm:report.maxDisplacementMm,maxDropMm:report.maxDropMm,maxRotationDeg:report.maxRotationDeg,contactDepthMm:report.contactQuality?.maxDepthMm??null,failedParts:report.parts.filter(p=>p.failed).map(p=>({partId:p.partId,code:p.code}))});
  if(signal.aborted){report=physicsError(input,{code:'PHYSICS_CANCELLED',message:'物理检查已取消，未完成精度复核'});break;}
  // Engine failures, invalid geometry, malformed results and cancellation are not precision retries.
  if(report.status==='error'&&(report.error?.code!=='PHYSICS_CONTACT_QUALITY_ERROR'||report.contactQuality?.checkedPartCount!==input.parts.length))break;
  if(index===0){reason=trigger(report);if(reason==='none'){outcome='single-pass';break;}if(reason==='contact-quality'&&levels.length<3&&input.parts.length<=250)levels.push('high');}
  if(previous&&reliable(previous)&&reliable(report)){comparison=comparePrecisionResults(previous,report);if(comparison.consistent){outcome='confirmed';break;}}
  previous=report;outcome='exhausted';
 }
 report??=physicsError(input,{code:'PHYSICS_ENGINE_ERROR',message:'没有生成完整精度检查结果'});
 if(outcome==='exhausted'&&reliable(report)){
  const message='已完成可用精度档位，但未获得相邻两档接触合格且位移判定一致的结果。本次轨迹仅供诊断，不能据此判断结构稳定或放行生产。';
  report.status='error';report.passed=false;report.error={code:'PHYSICS_PRECISION_UNCONVERGED',message};
  report.diagnostics=report.diagnostics.filter(d=>!['PHYSICS_PASSED','PHYSICS_FAILED','PHYSICS_MODULE_MOVED','PHYSICS_ASSEMBLY_MOVED'].includes(d.code));
  report.diagnostics.push({code:'PHYSICS_PRECISION_UNCONVERGED',severity:'error',message});
 }
 report.adaptivePrecision={policy:'auto-v1',metrics,attempts,trigger:reason,outcome,...(comparison?{comparison}:{})};report.elapsedMs=performance.now()-start;
 if(attempts.length>1)report.diagnostics.push({code:'PHYSICS_PRECISION_RETRY',severity:'info',message:`共计算 ${attempts.length} 档精度（重算 ${attempts.length-1} 次）；${outcome==='confirmed'?'相邻两档已通过接触复核和位移一致性核对':outcome==='exhausted'?'达到精度阶梯上限，仍不能确认可靠结果':'计算已中断'}。`});
 if(outcome!=='interrupted')progress({phase:'validating',ratio:1,message:report.status==='error'?'物理精度检查结束，结果未获确认':'物理精度检查完成',elapsedMs:report.elapsedMs});return report;
}
