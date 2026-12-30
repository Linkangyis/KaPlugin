import {newQuickJSWASMModuleFromVariant,newVariant,type QuickJSContext} from 'quickjs-emscripten-core'
import release from '@jitl/quickjs-wasmfile-release-sync'
import wasm from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import bootstrap from './sandbox.js?raw'

let vm:QuickJSContext
let requestID=0
async function initialize(source:string){
 const q=await newQuickJSWASMModuleFromVariant(newVariant(release,{wasmLocation:wasm}))
 vm=q.newContext()
 vm.runtime.setMemoryLimit(128*1024*1024)
 const report=vm.newFunction('__report',arg=>{self.postMessage({id:requestID,progress:vm.getString(arg)})})
 vm.setProp(vm.global,'__report',report);report.dispose()
 vm.unwrapResult(vm.evalCode(bootstrap,'kap-sdk.js')).dispose()
 vm.unwrapResult(vm.evalCode(source,'extension.js')).dispose()
}
self.onmessage=async({data})=>{
 requestID=data.id
 try{
  if(data.type==='start')await initialize(data.code)
  const fn=vm.getProp(vm.global,'__run'),arg=vm.newString(data.json)
  const promise=vm.unwrapResult(vm.callFunction(fn,vm.undefined,arg));fn.dispose();arg.dispose()
  try{
   for(;;){
    const state=vm.getPromiseState(promise)
    if(state.type==='fulfilled'){const value=vm.getString(state.value);state.value.dispose();self.postMessage({id:data.id,value});break}
    if(state.type==='rejected'){const e=vm.dump(state.error);state.error.dispose();throw Error(e?.message??String(e))}
    if(!vm.runtime.hasPendingJob())throw Error('扩展 Promise 未关联任何待执行工作')
    vm.unwrapResult(vm.runtime.executePendingJobs())
   }
  }finally{promise.dispose()}
 }catch(error){self.postMessage({id:data.id,error:error instanceof Error?error.message:String(error)})}
}
