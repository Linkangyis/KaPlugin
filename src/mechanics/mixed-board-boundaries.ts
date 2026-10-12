import * as THREE from 'three';
import {localToWorld,normalizeProfile} from '../core/geometry';
import type {Part,Vec3} from '../core/types';
import {convexPolygons} from '../physics/colliders';
import type {UnitQuaternion} from './floating-base-physics';

/** Geometry-only reusable contract. These raw helpers confer NO source,
 * dynamics or production capability. Admission remains with an actual-source
 * compiler; coordinates carry explicit units and are never called angles. */
export type BoardBoundaryMotion={kind:'fixed'}|{kind:'rotation';coordinateIndex:number;unit:'rad';axisFrameMm:Vec3}|{kind:'translation';coordinateIndex:number;unit:'mm';axisFrameUnit:Vec3};
export interface MovingBoardBoundary {bodyId:string;part:Part;motion:BoardBoundaryMotion;cells:BoardConvexCell[];outerEnvelope:{vertices:Vec3[];radiusMm:number}}
export interface BoardConvexCell {vertices:Vec3[];ringSize:number;radiusMm:number}
export interface MixedBoundaryPose {positionWorldMm:Vec3;rotationWorld:UnitQuaternion;coordinates:readonly number[]}
export interface BoardMaterialPoint {bodyId:string;partId:string;pointInitialFrameMm:Vec3}
const EPS=1e-10;
const compiledBoundaries=new WeakSet<MovingBoardBoundary>();
const staticPairProofs=new WeakMap<MovingBoardBoundary,WeakSet<MovingBoardBoundary>>();
const sub=(a:Vec3,b:Vec3):Vec3=>a.map((v,i)=>v-b[i]) as Vec3,add=(a:Vec3,b:Vec3):Vec3=>a.map((v,i)=>v+b[i]) as Vec3,scale=(a:Vec3,s:number):Vec3=>a.map(v=>v*s) as Vec3;
const dot=(a:Vec3,b:Vec3)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function vector(v:readonly number[],n:number,label:string){if(v.length!==n||!v.every(Number.isFinite))throw new Error(label+' requires finite coordinates.');}
function frozen<T>(v:T):T{if(v&&typeof v==='object'){Object.values(v).forEach(frozen);Object.freeze(v);}return v;}
function qvalue(m:BoardBoundaryMotion,q:readonly number[]){if(!q.every(Number.isFinite))throw new Error('Independent coordinates must be finite.');if(m.kind==='fixed')return 0;if(!Number.isInteger(m.coordinateIndex)||m.coordinateIndex<0||m.coordinateIndex>=q.length)throw new Error('Moving boundary coordinate is absent.');return q[m.coordinateIndex];}
export function boardPointFrame(m:BoardBoundaryMotion,p:Vec3,q:readonly number[]):Vec3{
  const value=qvalue(m,q);if(m.kind==='fixed')return[...p];if(m.kind==='translation')return add(p,scale(m.axisFrameUnit,value));
  const v=sub(p,m.axisFrameMm),c=Math.cos(value),s=Math.sin(value);return add(m.axisFrameMm,[c*v[0]-s*v[1],s*v[0]+c*v[1],v[2]]);
}
/** Actual extruded polygon cells, including all true holes and board thickness. */
export function compileMovingBoardBoundary(bodyId:string,part:Part,motion:BoardBoundaryMotion):MovingBoardBoundary{
  if(!bodyId||!part.id)throw new Error('Board boundary requires actual body and Part IDs.');
  if(!Number.isFinite(part.thickness)||part.thickness<=0)throw new Error('Real material requires positive finite thickness.');
  vector(part.position,3,'Actual board position');vector(part.rotation,3,'Actual board rotation');
  if((motion.kind==='rotation'&&motion.unit!=='rad')||(motion.kind==='translation'&&motion.unit!=='mm'))throw new Error('Moving boundary coordinates require explicit rad/mm units.');
  if(motion.kind==='rotation')vector(motion.axisFrameMm,3,'Actual rotation axis');
  if(motion.kind==='translation'){vector(motion.axisFrameUnit,3,'Actual guide direction');if(Math.abs(Math.hypot(...motion.axisFrameUnit)-1)>1e-12)throw new Error('Guide direction must be unit length.');}
  const cells=convexPolygons(part).map(ring=>{const vertices=[-part.thickness/2,part.thickness/2].flatMap(z=>ring.map(([x,y])=>localToWorld(part,[x,y,z]))),radiusMm=motion.kind==='rotation'?Math.max(...vertices.map(p=>Math.hypot(p[0]-motion.axisFrameMm[0],p[1]-motion.axisFrameMm[1]))):0;return{vertices,ringSize:ring.length,radiusMm};});
  if(!cells.length)throw new Error('Part has no material cells.');const outerVertices=normalizeProfile(part).outline.flatMap(([x,y])=>[-part.thickness/2,part.thickness/2].map(z=>localToWorld(part,[x,y,z]))),outerEnvelope={vertices:outerVertices,radiusMm:motion.kind==='rotation'?Math.max(...outerVertices.map(p=>Math.hypot(p[0]-motion.axisFrameMm[0],p[1]-motion.axisFrameMm[1]))):0};
  const boundary=frozen({bodyId,part:structuredClone(part),motion:structuredClone(motion),cells,outerEnvelope});compiledBoundaries.add(boundary);return boundary;
}
/** Unit-aware point Jacobian: columns 0..2 are base mm, 3..5 base rad,
 * remaining columns use their coordinate descriptors (e.g. rad then mm). */
export function movingBoundaryPointState(boundary:MovingBoardBoundary,point:BoardMaterialPoint,pose:MixedBoundaryPose,directionWorldUnit:Vec3){
  if(point.bodyId!==boundary.bodyId||point.partId!==boundary.part.id)throw new Error('Point must refer to the actual board body.');
  vector(point.pointInitialFrameMm,3,'Real point');vector(pose.positionWorldMm,3,'Base position');vector(pose.rotationWorld,4,'Base quaternion');vector(directionWorldUnit,3,'Contact normal');
  if(Math.abs(Math.hypot(...pose.rotationWorld)-1)>1e-12||Math.abs(Math.hypot(...directionWorldUnit)-1)>1e-12)throw new Error('Base quaternion and contact normal must be unit length.');
  const p=boardPointFrame(boundary.motion,point.pointInitialFrameMm,pose.coordinates),rotation=new THREE.Quaternion(...pose.rotationWorld),lever=new THREE.Vector3(...p).applyQuaternion(rotation).toArray() as Vec3,jacobian=[...directionWorldUnit,...cross(lever,directionWorldUnit),...Array(pose.coordinates.length).fill(0)];
  const m=boundary.motion;let derivative:Vec3=[0,0,0];if(m.kind==='rotation'){const r=sub(p,m.axisFrameMm);derivative=[-r[1],r[0],0];}else if(m.kind==='translation')derivative=[...m.axisFrameUnit];
  if(m.kind!=='fixed')jacobian[6+m.coordinateIndex]=dot(new THREE.Vector3(...derivative).applyQuaternion(rotation).toArray() as Vec3,directionWorldUnit);
  return{pointFrameMm:p,pointWorldMm:add(pose.positionWorldMm,lever),jacobian};
}
export function movingBoundaryNormalJacobian(a:MovingBoardBoundary,pa:BoardMaterialPoint,b:MovingBoardBoundary,pb:BoardMaterialPoint,pose:MixedBoundaryPose,normalWorldAtoB:Vec3){
  const aa=movingBoundaryPointState(a,pa,pose,normalWorldAtoB),bb=movingBoundaryPointState(b,pb,pose,normalWorldAtoB);return{a:aa,b:bb,normalJacobian:bb.jacobian.map((v,i)=>v-aa.jacobian[i]),signedPointGapMm:dot(sub(bb.pointWorldMm,aa.pointWorldMm),normalWorldAtoB)};
}

type Box={min:Vec3;max:Vec3};
type CellPose={vertices:Vec3[];normals:Vec3[];edges:Vec3[];box:Box};
function box(vertices:Vec3[]):Box{return{min:[0,1,2].map(k=>Math.min(...vertices.map(p=>p[k]))) as Vec3,max:[0,1,2].map(k=>Math.max(...vertices.map(p=>p[k]))) as Vec3};}
function unit(v:Vec3):Vec3|null{const n=Math.hypot(...v);return n>1e-12?scale(v,1/n):null;}
function distinct(vectors:Vec3[]):Vec3[]{const result:Vec3[]=[];for(const v of vectors){const n=unit(v);if(n&&!result.some(r=>Math.hypot(...cross(n,r))<1e-12))result.push(n);}return result;}
function cellPose(b:MovingBoardBoundary,c:BoardConvexCell,q:readonly number[]):CellPose{
  const vertices=c.vertices.map(p=>boardPointFrame(b.motion,p,q)),n=c.ringSize,normal=unit(sub(vertices[n],vertices[0]))!,edges=distinct(vertices.slice(0,n).map((p,i)=>sub(vertices[(i+1)%n],p)));
  return{vertices,normals:distinct([normal,...edges.map(e=>cross(e,normal))]),edges:[normal,...edges],box:box(vertices)};
}
function* axes(a:CellPose,b:CellPose):Generator<Vec3>{yield[1,0,0];yield[0,1,0];yield[0,0,1];yield*a.normals;yield*b.normals;for(const ea of a.edges)for(const eb of b.edges){const n=unit(cross(ea,eb));if(n)yield n;}}
function span(c:CellPose,n:Vec3):[number,number]{let lo=Infinity,hi=-Infinity;for(const p of c.vertices){const d=dot(p,n);lo=Math.min(lo,d);hi=Math.max(hi,d);}return[lo,hi];}
function separation(a:CellPose,b:CellPose,n:Vec3){const[al,ah]=span(a,n),[bl,bh]=span(b,n);return{forward:bl-ah,reverse:al-bh};}
function penetration(a:CellPose,b:CellPose):number{let depth=Infinity;for(const n of axes(a,b)){const s=separation(a,b,n),gap=Math.max(s.forward,s.reverse);if(gap>=-EPS)return 0;depth=Math.min(depth,-gap);}return depth;}
function curveError(b:MovingBoardBoundary,c:{radiusMm:number},from:readonly number[],to:readonly number[],axis:Vec3){if(b.motion.kind!=='rotation')return 0;const d=qvalue(b.motion,to)-qvalue(b.motion,from);return c.radiusMm*d*d*Math.hypot(axis[0],axis[1])/8;}
function sweptBox(b:MovingBoardBoundary,c:BoardConvexCell,start:CellPose,end:CellPose,from:readonly number[],to:readonly number[]):Box{const e=curveError(b,c,from,to,[1,0,0]);return{min:[0,1,2].map(k=>Math.min(start.box.min[k],end.box.min[k])-(k===2?0:e)) as Vec3,max:[0,1,2].map(k=>Math.max(start.box.max[k],end.box.max[k])+(k===2?0:e)) as Vec3};}
function separatedBoxes(a:Box,b:Box){return[0,1,2].some(k=>Math.min(a.max[k],b.max[k])-Math.max(a.min[k],b.min[k])<=EPS);}
export interface BoardIntervalResult {
  status:'passed'|'failed'|'incomplete';physicalPassed:false;from:readonly number[];to:readonly number[];sourcePartIds:string[];
  checkedBoardPairs:number;certifiedCellIntervals:number;subdivisions:number;maximumDepth:number;code?:string;partA?:string;partB?:string;atFraction?:number;penetrationMm?:number;
  certifiedBoardEnvelopes:number;cachedRigidBoardPairs:number;
  scope:string;
}
/** Continuous material proof for actual independent straight coordinate paths.
 * Fixed-axis rotation has a certified projected chord error R*delta²/8;
 * translation has zero chord error. A separating SAT axis at BOTH endpoints
 * beyond that bound proves the entire interval. Midpoint subdivision only
 * refines geometry proof: it never changes dynamics dt or coordinate values.
 * Common floating-base pose cancels from mutual material separation. */
export function certifyMovingBoardInterval(boundaries:readonly MovingBoardBoundary[],from:readonly number[],to:readonly number[],options:{maximumDepth?:number;maximumCellIntervals?:number;cancelled?:()=>boolean}={}):BoardIntervalResult{
  const maxDepth=options.maximumDepth??10,maxIntervals=options.maximumCellIntervals??250000;
  if(!boundaries.length||from.length!==to.length||!from.length||![...from,...to].every(Number.isFinite)||!Number.isInteger(maxDepth)||maxDepth<0||maxDepth>24||!Number.isInteger(maxIntervals)||maxIntervals<1)throw new Error('Invalid actual material interval or explicit proof budget.');
  const partIds=boundaries.map(b=>b.part.id);if(new Set(partIds).size!==partIds.length)throw new Error('Each actual Part must occur exactly once.');
  const bodyMotions=new Map<string,string>(),units=new Map<number,string>();for(const b of boundaries){const motion=JSON.stringify(b.motion),previous=bodyMotions.get(b.bodyId);if(previous&&previous!==motion)throw new Error('Parts of one rigid body must share the same actual motion.');bodyMotions.set(b.bodyId,motion);qvalue(b.motion,from);qvalue(b.motion,to);if(b.motion.kind!=='fixed'){const prior=units.get(b.motion.coordinateIndex);if(prior&&prior!==b.motion.unit)throw new Error('One independent coordinate cannot be both rad and mm.');units.set(b.motion.coordinateIndex,b.motion.unit);}}
  const result:BoardIntervalResult={status:'passed',physicalPassed:false,from:[...from],to:[...to],sourcePartIds:partIds,checkedBoardPairs:0,certifiedCellIntervals:0,subdivisions:0,maximumDepth:0,certifiedBoardEnvelopes:0,cachedRigidBoardPairs:0,scope:'Actual convex decompositions of every cut polygon, its holes and finite thickness; entire declared independent rad/mm straight coordinate interpolation only. Separated whole-board outer envelopes are conservative supersets, never filled-hole collision geometry. Same-body immutable pairs retain their previously proved fixed relative geometry. This is not loaded dynamics, ground, energy, friction or production acceptance.'};
  let examined=0;
  const fail=(status:'failed'|'incomplete',code:string,a:MovingBoardBoundary,b:MovingBoardBoundary,t:number,depth?:number)=>{result.status=status;result.code=code;result.partA=a.part.id;result.partB=b.part.id;result.atFraction=t;result.penetrationMm=depth;return false;};
  const prove=(a:MovingBoardBoundary,ca:BoardConvexCell,b:MovingBoardBoundary,cb:BoardConvexCell,q0:readonly number[],q1:readonly number[],t0:number,t1:number,depth:number):boolean=>{
    if(options.cancelled?.())return fail('incomplete','MATERIAL_PROOF_CANCELLED',a,b,t0);
    if(++examined>maxIntervals)return fail('incomplete','MATERIAL_PROOF_BUDGET_EXHAUSTED',a,b,t0);
    result.maximumDepth=Math.max(result.maximumDepth,depth);const a0=cellPose(a,ca,q0),a1=cellPose(a,ca,q1),b0=cellPose(b,cb,q0),b1=cellPose(b,cb,q1);
    if(separatedBoxes(sweptBox(a,ca,a0,a1,q0,q1),sweptBox(b,cb,b0,b1,q0,q1))){result.certifiedCellIntervals++;return true;}
    for(const[n,t]of[[0,t0],[1,t1]] as const){const overlap=penetration(n?a1:a0,n?b1:b0);if(overlap>EPS)return fail('failed','ACTUAL_MATERIAL_OVERLAP',a,b,t,overlap);}
    for(const n of [...axes(a0,b0),...axes(a1,b1)]){const s=separation(a0,b0,n),e=separation(a1,b1,n),error=curveError(a,ca,q0,q1,n)+curveError(b,cb,q0,q1,n);
      if(Math.max(Math.min(s.forward,e.forward),Math.min(s.reverse,e.reverse))>=error-EPS){result.certifiedCellIntervals++;return true;}}
    if(depth>=maxDepth)return fail('incomplete','MATERIAL_INTERVAL_UNPROVED',a,b,t0);
    const mid=q0.map((v,i)=>v+(q1[i]-v)/2),tm=t0+(t1-t0)/2;result.subdivisions++;
    return prove(a,ca,b,cb,q0,mid,t0,tm,depth+1)&&prove(a,ca,b,cb,mid,q1,tm,t1,depth+1);
  };
  for(let i=0;i<boundaries.length;i++)for(let j=i+1;j<boundaries.length;j++){
    const a=boundaries[i],b=boundaries[j];result.checkedBoardPairs++;
    if(options.cancelled?.()){fail('incomplete','MATERIAL_PROOF_CANCELLED',a,b,0);return result;}
    const sameBody=a.bodyId===b.bodyId,cacheable=sameBody&&compiledBoundaries.has(a)&&compiledBoundaries.has(b);
    if(cacheable&&staticPairProofs.get(a)?.has(b)){result.cachedRigidBoardPairs++;continue;}
    const wholeBox=(boundary:MovingBoardBoundary)=>{const end=sameBody?from:to,points=[...boundary.outerEnvelope.vertices.map(p=>boardPointFrame(boundary.motion,p,from)),...boundary.outerEnvelope.vertices.map(p=>boardPointFrame(boundary.motion,p,end))],bound=box(points),error=curveError(boundary,boundary.outerEnvelope,from,end,[1,0,0]);bound.min[0]-=error;bound.min[1]-=error;bound.max[0]+=error;bound.max[1]+=error;return bound;};
    if(separatedBoxes(wholeBox(a),wholeBox(b))){result.certifiedBoardEnvelopes++;if(cacheable){const proofs=staticPairProofs.get(a)??new WeakSet();proofs.add(b);staticPairProofs.set(a,proofs);}continue;}
    // Same-body geometry is rigid, but never exempt its initial real material.
    const end=sameBody?from:to;
    for(const ca of a.cells)for(const cb of b.cells)if(!prove(a,ca,b,cb,from,end,0,1,0))return result;
    if(cacheable){const proofs=staticPairProofs.get(a)??new WeakSet();proofs.add(b);staticPairProofs.set(a,proofs);}
  }
  return result;
}

/** True exterior/hole vertices for mapping source material into another
 * common-base pose. This never replaces the full solid interval geometry. */
export function boardBoundaryVertices(boundary:MovingBoardBoundary):BoardMaterialPoint[]{const p=normalizeProfile(boundary.part);return[p.outline,...p.holes].flatMap(r=>r.flatMap(([x,y])=>[-boundary.part.thickness/2,boundary.part.thickness/2].map(z=>({bodyId:boundary.bodyId,partId:boundary.part.id,pointInitialFrameMm:localToWorld(boundary.part,[x,y,z])}))));}
