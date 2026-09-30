import {inspectAssembly,assemblyError} from './assembly-inspection';
import type {Project} from '../core/types';
const scope=self as unknown as {onmessage:((event:MessageEvent<Project>)=>void)|null;postMessage:(value:unknown)=>void};
scope.onmessage=event=>{try{scope.postMessage({type:'result',result:inspectAssembly(event.data,(ratio,message)=>scope.postMessage({type:'progress',ratio,message}))});}catch(error){scope.postMessage({type:'result',result:assemblyError(event.data,error)});}};
