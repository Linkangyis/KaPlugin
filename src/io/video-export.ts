import {EditorError,type Project} from '../core/types';
import {AssemblyVideoRenderer} from '../render/video-frame-renderer';
import {planAssemblyVideo,videoFrameTiming,type AssemblyVideoOptions,type VideoPlan} from './video-plan';
export type {AssemblyVideoOptions} from './video-plan';

class VideoEncoderClient {
  private worker=new Worker(new URL('./video-encoder.worker.ts',import.meta.url),{type:'module'});
  private nextId=0;
  private waiting=new Map<number,{resolve:(value:any)=>void;reject:(error:unknown)=>void}>();
  private stopped=false;
  constructor(private signal?:AbortSignal){
    this.worker.onmessage=event=>{const {id,ok,result,message}=event.data,request=this.waiting.get(id);if(!request)return;this.waiting.delete(id);if(ok)request.resolve(result);else request.reject(new EditorError('VIDEO_ENCODING_FAILED',message));};
    this.worker.onerror=event=>{event.preventDefault();this.stop(new EditorError('VIDEO_ENCODING_FAILED',event.message||'后台视频编码失败'));};
    this.signal?.addEventListener('abort',this.abort,{once:true});if(this.signal?.aborted)this.abort();
  }
  private abort=()=>this.stop(new EditorError('VIDEO_CANCELLED','视频导出已取消，未写入文件'));
  private stop(error:unknown){if(this.stopped)return;this.stopped=true;this.worker.terminate();for(const pending of this.waiting.values())pending.reject(error);this.waiting.clear();}
  request(type:string,args:Record<string,unknown>={},transfer:Transferable[]=[]):Promise<any>{
    if(this.stopped)return Promise.reject(new EditorError(this.signal?.aborted?'VIDEO_CANCELLED':'VIDEO_ENCODING_FAILED',this.signal?.aborted?'视频导出已取消，未写入文件':'视频编码器已关闭'));
    const id=++this.nextId;return new Promise((resolve,reject)=>{this.waiting.set(id,{resolve,reject});try{this.worker.postMessage({id,type,...args},transfer);}catch(error){this.waiting.delete(id);reject(error);}});
  }
  dispose(){this.signal?.removeEventListener('abort',this.abort);this.stop(new EditorError('VIDEO_ENCODING_FAILED','视频编码器已关闭'));}
}
function throwIfCancelled(signal?:AbortSignal){if(signal?.aborted)throw new EditorError('VIDEO_CANCELLED','视频导出已取消，未写入文件');}
async function waitReady(ready:Promise<void>,signal?:AbortSignal){
  if(signal?.aborted){void ready.catch(()=>{});throwIfCancelled(signal);}if(!signal)return ready;
  let abort:()=>void=()=>{};
  try{await Promise.race([ready,new Promise<never>((_resolve,reject)=>{abort=()=>reject(new EditorError('VIDEO_CANCELLED','视频导出已取消，未写入文件'));signal.addEventListener('abort',abort,{once:true});})]);}finally{signal.removeEventListener('abort',abort);}
}
export async function exportAssemblyVideo(project:Project,options:AssemblyVideoOptions={}):Promise<Blob>{
  const plan:VideoPlan=planAssemblyVideo(project,options),{signal}=options,progress=options.progress||(()=>{});
  throwIfCancelled(signal);
  if(typeof VideoFrame==='undefined')throw new EditorError('VIDEO_UNSUPPORTED','当前运行环境不支持视频导出，请更新 Microsoft Edge WebView2 后重试');
  const camera=options.camera||project.cameras.find(camera=>camera.id===options.cameraId);
  if(options.cameraId&&!camera)throw new EditorError('NOT_FOUND','视频导出相机不存在');
  let renderer:AssemblyVideoRenderer|undefined,encoder:VideoEncoderClient|undefined;
  try{
    progress('检查 H.264 编码能力…');encoder=new VideoEncoderClient(signal);await encoder.request('init',{plan});throwIfCancelled(signal);
    progress('准备模型、材质和固定镜头…');throwIfCancelled(signal);renderer=new AssemblyVideoRenderer(project,{width:plan.width,height:plan.height,camera});await waitReady(renderer.ready(),signal);throwIfCancelled(signal);
    let lastProgress=-Infinity;
    for(let index=0;index<plan.frameCount;index++){
      throwIfCancelled(signal);const timing=videoFrameTiming(plan,index),canvas=renderer.render(timing.time);
      const frame=new VideoFrame(canvas,{timestamp:timing.timestamp,duration:timing.duration,alpha:'discard'});
      try{await encoder.request('frame',{frame,index},[frame]);}finally{frame.close();}
      const now=performance.now();if(now-lastProgress>=100||index===plan.frameCount-1){progress(`渲染并编码 ${index+1} / ${plan.frameCount} 帧 · ${plan.fps} fps`,(index+1)/plan.frameCount);lastProgress=now;}
      // Yield explicitly even when the codec is fast, keeping progress/cancel and the editor responsive.
      if(index%4===3)await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    throwIfCancelled(signal);progress('封装 MP4 并校验完整帧数…');
    const result=await encoder.request('finish');throwIfCancelled(signal);
    if(!(result.blob instanceof Blob)||!result.blob.size||result.frames!==plan.frameCount)throw new EditorError('VIDEO_ENCODING_FAILED','视频文件或帧数校验失败');
    progress(`已完成 ${plan.frameCount} 帧，准备保存…`,1);return result.blob;
  }finally{encoder?.dispose();renderer?.dispose();}
}
