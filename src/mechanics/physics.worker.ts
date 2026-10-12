/// <reference lib="webworker" />
import {inspectMechanismLoadedDynamics} from './planar-train-physics';
import {publicMechanismPhysicsReport} from './physics-report';
const context=self as unknown as DedicatedWorkerGlobalScope;
context.onmessage=async event=>{try{const {project,mechanismId,request}=event.data;const report=await inspectMechanismLoadedDynamics(project,mechanismId,{...request,onProgress:(ratio,message)=>context.postMessage({type:'progress',ratio,message})});context.postMessage({type:'result',report:publicMechanismPhysicsReport(report)});}catch(error:any){context.postMessage({type:'error',code:error.code,message:error.message||String(error)});}};
