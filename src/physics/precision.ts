import * as THREE from 'three';
import {partQuaternion} from '../core/geometry';
import type {PhysicsInput,PhysicsPrecisionLevel,PhysicsPrecisionMetrics,PhysicsPrecisionProfile} from './types';

export const PRECISION_LEVELS:readonly PhysicsPrecisionLevel[]=['standard','refined','high'];
const profiles:Record<PhysicsPrecisionLevel,Readonly<PhysicsPrecisionProfile>>={
 standard:{level:'standard',substeps:4,solverIterations:12,internalPgsIterations:2,maxCcdSubsteps:8,contactFrequencyHz:240},
 refined:{level:'refined',substeps:8,solverIterations:20,internalPgsIterations:4,maxCcdSubsteps:12,contactFrequencyHz:240},
 high:{level:'high',substeps:16,solverIterations:32,internalPgsIterations:8,maxCcdSubsteps:16,contactFrequencyHz:240}
};
export function precisionProfile(level:PhysicsPrecisionLevel='standard'):Readonly<PhysicsPrecisionProfile>{
 if(!Object.prototype.hasOwnProperty.call(profiles,level))throw Object.assign(new Error('未知的物理精度档位'),{code:'INVALID_PHYSICS_PRECISION'});
 return profiles[level];
}
export const precisionLabel=(level:PhysicsPrecisionLevel)=>({standard:'标准',refined:'精细',high:'高精度'})[level];

/** A translation-invariant heuristic, not a claim to increase Rapier's f32 mantissa. */
export function precisionMetrics(input:PhysicsInput):PhysicsPrecisionMetrics{
 const bounds=new THREE.Box3(),point=new THREE.Vector3();let thickness=Infinity,edge=Infinity,clearance=Infinity;
 for(const part of input.parts){
  if(part.thickness>0&&Number.isFinite(part.thickness))thickness=Math.min(thickness,part.thickness);
  const q=partQuaternion(part),origin=new THREE.Vector3(...part.position);
  for(const [x,y]of part.outline)for(const z of [-part.thickness/2,part.thickness/2])bounds.expandByPoint(point.set(x,y,z).applyQuaternion(q).add(origin));
  for(const ring of [part.outline,...part.holes])for(let i=0;i<ring.length;i++){
   const a=ring[i],b=ring[(i+1)%ring.length],length=Math.hypot(a[0]-b[0],a[1]-b[1]);if(length>1e-9&&Number.isFinite(length))edge=Math.min(edge,length);
  }
 }
 for(const joint of input.joints)if(joint.type!=='glue'&&Number.isFinite(joint.clearance)&&joint.clearance>0)clearance=Math.min(clearance,joint.clearance);
 const size=bounds.isEmpty()?new THREE.Vector3():bounds.getSize(new THREE.Vector3()),span=Math.max(size.x,size.y,size.z);
 const minThicknessMm=Number.isFinite(thickness)?thickness:0,minEdgeMm=Number.isFinite(edge)?edge:0,conditionRatio=minThicknessMm>0?span/minThicknessMm:0,reasons:string[]=[];
 if(minThicknessMm>0&&minThicknessMm<1)reasons.push('最薄板材小于 1 mm');
 if(minEdgeMm>0&&minEdgeMm<.1)reasons.push('轮廓含小于 0.1 mm 的短边');
 if(clearance<.04)reasons.push('连接记录含小于 0.04 mm 的正间隙');
 if(conditionRatio>2000)reasons.push('整体跨度超过最薄板厚的 2000 倍');
 const recommendedLevel=conditionRatio>=2000||minThicknessMm>0&&minThicknessMm<1?'high':reasons.length?'refined':'standard';
 return {sceneSpanMm:span,minThicknessMm,minEdgeMm,minDeclaredClearanceMm:Number.isFinite(clearance)?clearance:null,conditionRatio,initialLevel:'standard',recommendedLevel,reasons};
}
