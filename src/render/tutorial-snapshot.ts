import * as THREE from 'three';
import type {CameraPreset,Project,Vec3} from '../core/types';
import {localToWorld,partQuaternion} from '../core/geometry';
import {SnapshotRenderer} from './snapshot';
import {planTutorialContext,type TutorialConnection,type TutorialContext} from './tutorial-context';

export function containedImageRect(sourceWidth:number,sourceHeight:number,x:number,y:number,width:number,height:number){const scale=Math.min(width/sourceWidth,height/sourceHeight),w=sourceWidth*scale,h=sourceHeight*scale;return {x:x+(width-w)/2,y:y+(height-h)/2,width:w,height:h};}
function overviewCamera(plan:TutorialContext):CameraPreset{
 const direction=new THREE.Vector3();for(const offset of Object.values(plan.offsets))if(Math.hypot(...offset)>1e-6)direction.add(new THREE.Vector3(...offset).normalize());
 if(direction.lengthSq()<1e-6)direction.set(.65,.9,1);else{direction.normalize().multiplyScalar(.75);direction.add(new THREE.Vector3(.65,.55,.85));}
 return {id:'tutorial-context',name:'安装位置',position:direction.normalize().multiplyScalar(600).toArray() as Vec3,target:[0,0,0],projection:'orthographic',zoom:1};
}
function selectDetails(project:Project,plan:TutorialContext){
 const all=[...plan.connections,...plan.internalConnections],selected:TutorialConnection[]=[],targets=new Set<string>();
 for(const c of all)if(!targets.has(c.targetPartId)){selected.push(c);targets.add(c.targetPartId);if(selected.length===2)break;}
 if(selected.length===1){const first=selected[0],target=project.parts.find(p=>p.id===first.targetPartId)!,origin=localToWorld(target,first.targetAnchor);let best:TutorialConnection|undefined,bestDistance=1;
  for(const c of all){if(selected.includes(c))continue;const p=project.parts.find(p=>p.id===c.targetPartId)!,point=localToWorld(p,c.targetAnchor),distance=Math.hypot(...point.map((v,i)=>v-origin[i]));if(distance>bestDistance){best=c;bestDistance=distance;}}if(best)selected.push(best);
 }
 return selected;
}
/** Overview and genuine mating-location closeups, independently rendered at their actual aspect ratios. */
export async function renderTutorialSnapshot(project:Project,renderer:SnapshotRenderer,ids:string[],options:{width:number;height:number;stepId?:string;camera?:CameraPreset}):Promise<HTMLCanvasElement>{
 const plan=planTutorialContext(project,ids,options.stepId),detailOffsets={...plan.offsets},details=selectDetails(project,plan),numbers:Record<string,number>={};[...plan.connections,...plan.internalConnections].forEach((c,i)=>numbers[c.jointId]=i+1);
 // A first/base piece without an available receiver should not float with an arrow into empty space.
 if(!plan.connections.length)for(const id of plan.activePartIds)plan.offsets[id]=[0,0,0];
 const {width,height}=options,footer=25,bodyHeight=height-footer,mainWidth=details.length?Math.round(width*.69):width;
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d')!;ctx.fillStyle='#ffffff';ctx.fillRect(0,0,width,height);
 const main=await renderer.render({width:mainWidth,height:bodyHeight,tutorial:plan,arrows:true,labels:true,camera:options.camera||overviewCamera(plan),connectionNumbers:numbers});ctx.drawImage(main,0,0);main.width=main.height=1;
 if(details.length){
  const left=mainWidth+8,panelWidth=width-left-2,panelHeight=Math.floor((bodyHeight-(details.length-1)*9)/details.length);
  for(let index=0;index<details.length;index++){
   const c=details[index],moving=project.parts.find(p=>p.id===c.movingPartId)!,target=project.parts.find(p=>p.id===c.targetPartId)!,top=index*(panelHeight+9),number=numbers[c.jointId],baseOffset=detailOffsets[moving.id]||[0,0,0],length=Math.hypot(...baseOffset),offset=baseOffset.map(v=>length>12?v*12/length:v) as Vec3;
   const detail:TutorialContext={activePartIds:[moving.id],contextPartIds:[target.id],connections:[c],internalConnections:[],offsets:{[moving.id]:offset}};
   const to=new THREE.Vector3(...localToWorld(target,c.targetAnchor)),from=new THREE.Vector3(...localToWorld(moving,c.movingAnchor)).add(new THREE.Vector3(...offset)),q=partQuaternion(target),normal=new THREE.Vector3(0,0,1).applyQuaternion(q);
   const sign=Math.abs(c.targetAnchor[2])>.1?Math.sign(c.targetAnchor[2]):normal.dot(new THREE.Vector3(...offset))<0?-1:1;normal.multiplyScalar(sign);
   const direction=normal.multiplyScalar(1.5).add(new THREE.Vector3(1,0,0).applyQuaternion(q).multiplyScalar(.35)).add(new THREE.Vector3(0,1,0).applyQuaternion(q).multiplyScalar(.45)).normalize();
   const radius=Math.max(12,Math.min(32,project.joints.find(j=>j.id===c.jointId)?.tab?.width||12)),bounds=new THREE.Box3().setFromPoints([to,from]).expandByScalar(radius);
   const image=await renderer.render({width:panelWidth,height:panelHeight-27,tutorial:detail,arrows:true,labels:false,connectionNumbers:{[c.jointId]:number},focusBounds:{min:bounds.min.toArray() as Vec3,max:bounds.max.toArray() as Vec3},camera:{id:'connection-detail',name:'连接位置详图',position:to.clone().addScaledVector(direction,200).toArray() as Vec3,target:to.toArray() as Vec3,projection:'orthographic',zoom:1}});
   ctx.drawImage(image,left,top+27);image.width=image.height=1;ctx.strokeStyle='#b6c6cd';ctx.lineWidth=1;ctx.strokeRect(left+.5,top+.5,panelWidth-1,panelHeight-1);ctx.fillStyle='#e7eef0';ctx.fillRect(left+1,top+1,panelWidth-2,25);ctx.font='600 13px "Microsoft YaHei","Segoe UI",sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle='#365e6c';ctx.fillText(`${number}  ${moving.code} → ${target.code} · ${c.type==='glue'?'胶接定位':'插接定位'}`,left+8,top+14,panelWidth-16);
  }
 }
 ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle='#5b6d70';ctx.font='12px "Microsoft YaHei","Segoe UI",sans-serif';ctx.fillText('实色：本次零件  灰色：承接件  蓝圈：连接定位  蓝线：已有孔边',8,height-10,width-16);
 return canvas;
}
