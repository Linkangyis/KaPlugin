import {localToWorld,pointInRing} from '../core/geometry';
import type {Diagnostic,Vec3} from '../core/types';
import type {PhysicsInput,PhysicsPart} from './types';
function anchorInside(part:PhysicsPart,anchor:Vec3){return Math.abs(anchor[2])<=part.thickness/2+.15&&pointInRing([anchor[0],anchor[1]],part.outline)>=0&&!part.holes.some(h=>pointInRing([anchor[0],anchor[1]],h)>0);}
/** An ideal glued assembly has exactly one rigid transform, including cyclic glue graphs. */
export function glueGroups(input:PhysicsInput){
 const parts=new Map(input.parts.map(p=>[p.id,p])),parent=new Map(input.parts.map(p=>[p.id,p.id])),diagnostics:Diagnostic[]=[];
 const root=(id:string):string=>{let r=id;while(parent.get(r)!==r)r=parent.get(r)!;while(id!==r){const next=parent.get(id)!;parent.set(id,r);id=next;}return r;};
 let fixedGlueCount=0,mechanicalLockCount=0,contactConnectionCount=0;
 for(const joint of input.joints){
  if(joint.type!=='glue'){
   contactConnectionCount++;
   // Only an explicitly authored through-tab is promoted to a rigid assembled
   // connection. Ordinary tab-slot joints retain their removal/contact freedom.
   // Geometric validity is independently enforced by assembly_check before
   // production; physics does not invent a lock for malformed records.
   if(joint.type==='tab-slot'&&/(贯穿|承力插接)/.test(`${joint.name} ${joint.notes||''}`)){
    const a=parts.get(joint.partA),b=parts.get(joint.partB);
    if(a&&b){const ra=root(a.id),rb=root(b.id);if(ra!==rb)parent.set(rb,ra);mechanicalLockCount++;}
   }
   continue;
  }
  const a=parts.get(joint.partA),b=parts.get(joint.partB);
  if(!a||!b){diagnostics.push({severity:'warning',code:'PHYSICS_GLUE_NOT_APPLIED',jointId:joint.id,message:`胶接“${joint.name}”引用了不存在的片件，未固定。`});continue;}
  const wa=localToWorld(a,joint.anchorA),wb=localToWorld(b,joint.anchorB),distance=Math.hypot(...wa.map((v,i)=>v-wb[i]));
  // Fit clearance is not adhesive thickness: it must never permit remote sheets to be welded.
  const inA=anchorInside(a,joint.anchorA),inB=anchorInside(b,joint.anchorB);
  if(distance>.2||!inA||!inB){
   const reasons=[...(distance>.2?[`间距 ${distance.toFixed(3)} mm 超过0.2 mm贴合容差`]:[]),...(!inA?[`${a.code} 锚点位于孔洞或实体外`]:[]),...(!inB?[`${b.code} 锚点位于孔洞或实体外`]:[])];
   diagnostics.push({severity:'warning',code:'PHYSICS_GLUE_NOT_APPLIED',jointId:joint.id,message:`胶接“${joint.name}”未固定：${reasons.join('；')}。`});continue;
  }
  const ra=root(a.id),rb=root(b.id);if(ra!==rb)parent.set(rb,ra);fixedGlueCount++;
 }
 const grouped=new Map<string,PhysicsPart[]>();for(const p of input.parts){const key=root(p.id);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key)!.push(p);}
 const groups=[...grouped.values()].map(parts=>{parts.sort((a,b)=>a.id.localeCompare(b.id));return {id:parts[0].id,parts};}).sort((a,b)=>a.id.localeCompare(b.id));
 return {groups,fixedGlueCount,mechanicalLockCount,contactConnectionCount,diagnostics};
}
