import {EditorError, type CameraPreset, type Project} from '../core/types';

export interface AssemblyVideoOptions {
  width?:number; height?:number; fps?:number; bitrateMbps?:number;
  startTime?:number; endTime?:number; cameraId?:string; camera?:CameraPreset;
  signal?:AbortSignal; progress?:(message:string,ratio?:number)=>void;
}
export interface VideoPlan {
  width:number; height:number; fps:number; bitrateMbps:number;
  startTime:number; endTime:number; frameCount:number; duration:number;
}
export const MAX_VIDEO_BYTES=2*1024*1024*1024;
export function planAssemblyVideo(project:Pick<Project,'steps'>,options:AssemblyVideoOptions={}):VideoPlan {
  const total=project.steps.reduce((sum,step)=>sum+step.duration,0);
  if(!project.steps.length||!Number.isFinite(total)||total<=0)throw new EditorError('VIDEO_NO_STEPS','先添加有效的装配步骤，再导出装配视频');
  const width=options.width??1280,height=options.height??720,fps=options.fps??30,bitrateMbps=options.bitrateMbps??12;
  const startTime=options.startTime??0,endTime=options.endTime??total;
  if(!Number.isInteger(width)||width<256||width>3840||width%2||!Number.isInteger(height)||height<256||height>2160||height%2)throw new EditorError('INVALID_ARGUMENT','视频宽度须为256–3840、高度须为256–2160的偶数像素');
  if(!Number.isInteger(fps)||fps<1||fps>60)throw new EditorError('INVALID_ARGUMENT','视频帧率须为1–60的整数');
  if(!Number.isFinite(bitrateMbps)||bitrateMbps<1||bitrateMbps>50)throw new EditorError('INVALID_ARGUMENT','视频码率须为1–50 Mbps');
  if(!Number.isFinite(startTime)||!Number.isFinite(endTime)||startTime<0||startTime>=endTime||endTime>total+1e-8)throw new EditorError('INVALID_ARGUMENT',`导出范围须在0–${total.toFixed(3)}秒内，结束时间须大于开始时间`);
  // Quantize only the file duration; every frame uses its absolute index, never accumulated deltas.
  const frameCount=Math.ceil((endTime-startTime)*fps-1e-9),duration=frameCount/fps;
  if(!Number.isSafeInteger(frameCount)||frameCount<1)throw new EditorError('INVALID_ARGUMENT','视频范围过短或帧数超出支持范围');
  if(duration*bitrateMbps*1e6/8>MAX_VIDEO_BYTES*.95)throw new EditorError('VIDEO_TOO_LARGE','预计视频接近2 GiB保存上限，请降低码率或分段导出');
  return {width,height,fps,bitrateMbps,startTime,endTime,frameCount,duration};
}
export function videoFrameTiming(plan:VideoPlan,index:number){
  if(!Number.isInteger(index)||index<0||index>=plan.frameCount)throw new RangeError('视频帧编号越界');
  const timestamp=Math.round(index*1e6/plan.fps),duration=Math.round((index+1)*1e6/plan.fps)-timestamp;
  return {time:plan.startTime+index/plan.fps,timestamp,duration};
}
