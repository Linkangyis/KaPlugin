import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,type Browser} from 'playwright';
import {Input,BufferSource,ALL_FORMATS,EncodedPacketSink} from 'mediabunny';
import {EditorEngine} from '../src/core/engine';
import {createGearMechanismDemo} from '../src/io/gear-demo';
import {startBrowserTestServer} from './render-browser-harness';

test('实际机构PNG/current图片与H264视频导出保持制造数据、固定完整包络取景和真实变化的解码帧',{timeout:180000},async()=>{
  const engine=new EditorEngine(),created=await createGearMechanismDemo(engine),project=engine.getProject(created.projectId);
  const server=await startBrowserTestServer('mechanism-media','/__mechanism_media','<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');let browser:Browser|undefined;
  try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const page=await browser.newPage({viewport:{width:1200,height:900}}),errors:string[]=[];page.on('pageerror',error=>{if(error.message!=='WebSocket closed without opened.')errors.push(error.message);});
    await page.addInitScript('window.__name = value => value;');await page.goto(server.url);
    const result=await page.evaluate(async({project,mechanismId})=>{
      const imagePath='/src/io/image-export.ts',planPath='/src/io/image-plan.ts',videoPath='/src/io/video-export.ts',rendererPath='/src/render/video-frame-renderer.ts',runtimePath='/src/mechanics/runtime.ts';
      const {renderImage}=await import(imagePath),{planImage}=await import(planPath),{exportAssemblyVideo}=await import(videoPath),{AssemblyVideoRenderer}=await import(rendererPath),{prepareIsolatedMechanismRuntime}=await import(runtimePath);
      const before=JSON.stringify(project),pixels=async(blob:Blob)=>{const bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d')!;context.drawImage(bitmap,0,0);bitmap.close();const data=context.getImageData(0,0,canvas.width,canvas.height).data;canvas.width=canvas.height=1;return data;};
      const first=await renderImage(project,planImage(project,{poseMode:'mechanism',mechanismId,timeSec:0,width:480,height:360,transparent:true}));
      const later=await renderImage(project,planImage(project,{poseMode:'mechanism',mechanismId,inputAngleDeltaRad:1.15,width:480,height:360,transparent:true}));
      const a=await pixels(first),b=await pixels(later);let changed=0,transparent=0;for(let i=0;i<a.length;i+=4){if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>40)changed++;if(a[i+3]===0)transparent++;}
      const current=planImage(project,{pose:'current',width:480,height:360,transparent:true},{activeProjectId:project.id,poseMode:'mechanism',currentMechanism:{mechanismId,timeSec:.9,inputAngleDeltaRad:1.15}});
      const c=await pixels(await renderImage(project,current));let currentDifference=0;for(let i=0;i<b.length;i++)currentDifference+=Math.abs(b[i]-c[i]);
      const renderer=new AssemblyVideoRenderer(project,{width:384,height:288,poseMode:'mechanism',mechanismId,camera:{id:'fixed',name:'固定方向',position:[600,330,700],target:[0,0,0],projection:'orthographic',zoom:5}});await renderer.ready();
      const camera=renderer.camera,projection=[...camera.projectionMatrix.elements],matrix=[...camera.matrixWorld.elements],geometry=[...renderer.assembly.parts.values()].map((record:any)=>record.mesh.geometry);
      let maxClip=0;for(const time of [0,.37,1.25,2.8,4.2,5.97]){renderer.render(time);for(const record of renderer.assembly.parts.values())if(record.group.visible){
        const positions=record.mesh.geometry.getAttribute('position');const point=record.group.position.clone();for(let i=0;i<positions.count;i++){point.set(positions.getX(i),positions.getY(i),positions.getZ(i)).applyMatrix4(record.group.matrixWorld).project(camera);maxClip=Math.max(maxClip,Math.abs(point.x),Math.abs(point.y),Math.abs(point.z));}
      }}
      const stable=JSON.stringify(projection)===JSON.stringify(camera.projectionMatrix.elements)&&JSON.stringify(matrix)===JSON.stringify(camera.matrixWorld.elements),sameGeometry=geometry.every((g:any,index:number)=>[...renderer.assembly.parts.values()][index].mesh.geometry===g),visible=[...renderer.assembly.parts.values()].filter((record:any)=>record.group.visible).length;
      renderer.dispose();
      // Endpoints coincide after the full pose period, while the rod/slider pin
      // exceeds this narrow range in between. Reject before allocating an encoder.
      const limited=structuredClone(project),mechanics=limited.mechanics!,link=mechanics.sliderCranks[0];
      const limitedPin=mechanics.motionJoints.find(joint=>joint.id===link.sliderPinJointId)!;
      if(limitedPin.type!=='revolute')throw new Error('fixture slider pin must be revolute');limitedPin.limitsRad=[-.01,.01];
      let rangeCode='',encoderStarted=false;
      try{await exportAssemblyVideo(limited,{poseMode:'mechanism',mechanismId,width:384,height:288,fps:24,endTime:6,progress:(message:string)=>{if(message.includes('H.264'))encoderStarted=true;}});}
      catch(error:any){rangeCode=error.code;}
      const blob=await exportAssemblyVideo(project,{poseMode:'mechanism',mechanismId,width:384,height:288,fps:24,bitrateMbps:2,endTime:.75});
      const bytes=Array.from(new Uint8Array(await blob.arrayBuffer()));
      const url=URL.createObjectURL(blob),video=document.createElement('video');video.muted=true;video.preload='auto';document.body.append(video);
      let decodedDifference=0,decodedPixels=0;
      try{
        const loaded=new Promise<void>((resolve,reject)=>{video.onloadeddata=()=>resolve();video.onerror=()=>reject(new Error(video.error?.message??'MP4 decode failed'));});video.src=url;await loaded;
        const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;const context=canvas.getContext('2d')!,frames:Uint8ClampedArray[]=[];
        for(const time of [.001,.67]){const seek=new Promise<void>(resolve=>{video.onseeked=()=>resolve();});video.currentTime=time;await seek;context.drawImage(video,0,0);frames.push(context.getImageData(0,0,canvas.width,canvas.height).data);}
        for(let i=0;i<frames[0].length;i+=4){if(Math.abs(frames[0][i]-frames[1][i])+Math.abs(frames[0][i+1]-frames[1][i+1])+Math.abs(frames[0][i+2]-frames[1][i+2])>40)decodedDifference++;if(Math.min(frames[0][i],frames[0][i+1],frames[0][i+2])<220)decodedPixels++;}
        canvas.width=canvas.height=1;
      }finally{video.pause();video.removeAttribute('src');video.load();video.remove();URL.revokeObjectURL(url);}
      const frameRuntime=await prepareIsolatedMechanismRuntime(project,mechanismId);frameRuntime.dispose();
      return {mime:first.type,changed,transparent,currentDifference,current:current.metadata,maxClip,stable,sameGeometry,visible,rangeCode,encoderStarted,bytes,videoMime:blob.type,decodedDifference,decodedPixels,unchanged:before===JSON.stringify(project)};
    },{project,mechanismId:created.mechanismId});
    assert.equal(result.mime,'image/png');assert.ok(result.changed>300);assert.ok(result.transparent>1000);assert.equal(result.currentDifference,0,'current manual input delta must reproduce the exact mechanism frame');assert.equal(result.current.poseMode,'mechanism');assert.equal(result.current.timeSec,.9);
    assert.ok(result.maxClip<1,`material escaped fixed camera: ${result.maxClip}`);assert.equal(result.stable,true);assert.equal(result.sameGeometry,true);assert.equal(result.visible,107);assert.equal(result.unchanged,true);
    assert.equal(result.rangeCode,'MECHANISM_VIDEO_RANGE_UNCERTIFIED');assert.equal(result.encoderStarted,false,'equal endpoints must not hide an interior finite-joint violation');
    assert.equal(result.videoMime,'video/mp4');assert.ok(result.decodedDifference>100);assert.ok(result.decodedPixels>1000);
    const input=new Input({source:new BufferSource(new Uint8Array(result.bytes)),formats:ALL_FORMATS});try{const track=await input.getPrimaryVideoTrack();assert.ok(track);assert.equal(await track.getCodec(),'avc');let count=0;for await(const packet of new EncodedPacketSink(track).packets()){assert.ok(Math.abs(packet.timestamp-count/24)<1e-6);count++;}assert.equal(count,18);assert.ok(Math.abs(await input.computeDuration()-.75)<1e-6);}finally{input.dispose();}
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await server.close();}
});
