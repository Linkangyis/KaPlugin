import {inspectAssembly,assemblyError} from './assembly-inspection';
import type {Project} from '../core/types';
const scope=self as unknown as {onmessage:((event:MessageEvent<Project>)=>void)|null;postMessage:(value:unknown)=>void};
scope.onmessage=event=>{let last=-Infinity;try{scope.postMessage({type:'result',result:inspectAssembly(event.data,(ratio,message)=>{const now=performance.now();if(now-last>=100||ratio>=1){last=now;scope.postMessage({type:'progress',ratio,message});}})});}catch(error){scope.postMessage({type:'result',result:assemblyError(event.data,error)});}};
