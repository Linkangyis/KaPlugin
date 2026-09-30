import * as THREE from 'three';
import {partQuaternion} from '../core/geometry';
import {EditorError,type Diagnostic,type Part,type Project,type Vec3} from '../core/types';
import {convexPolygons} from '../physics/colliders';

/** Numerical contact tolerance, in mm. This is NOT a material fit allowance. */
export const SOLID_TOLERANCE_MM=.001;
const EPS=1e-10, MAX_PARTS=1000, MAX_VERTICES=50000, MAX_CELLS=20000;
const MAX_CELL_PAIRS=1000000, MAX_AXIS_TESTS=20000000, MAX_TIME_MS=15000;
type Box={min:Vec3;max:Vec3};
type Edge=[Vec3,Vec3];
type Cell={vertices:Vec3[];normals:Vec3[];directions:Vec3[];box:Box;edges:Edge[];triangles?:[Vec3,Vec3,Vec3][];ringSize:number};
type Solid={cells:Cell[];box:Box;part:Part};
type Budget={cellPairs:number;axisTests:number;started:number};
const cache=new WeakMap<Part,{signature:string;solid:Solid}>();
const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length2=(a:Vec3)=>dot(a,a);
const emptyBox=():Box=>({min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});
const expand=(box:Box,p:Vec3)=>{for(let i=0;i<3;i++){box.min[i]=Math.min(box.min[i],p[i]);box.max[i]=Math.max(box.max[i],p[i]);}};
const boxDistance2=(a:Box,b:Box)=>a.min.reduce((sum,v,i)=>sum+Math.max(0,v-b.max[i],b.min[i]-a.max[i])**2,0);
const boxOverlap=(a:Box,b:Box,tolerance=0)=>a.min.every((v,i)=>Math.min(a.max[i],b.max[i])-Math.max(v,b.min[i])>tolerance);
const newBudget=():Budget=>({cellPairs:0,axisTests:0,started:performance.now()});
function limit(b:Budget,axis=false,cost=1){
 if(axis)b.axisTests+=cost;else b.cellPairs++;
 if(b.cellPairs>MAX_CELL_PAIRS||b.axisTests>MAX_AXIS_TESTS||((!axis||b.axisTests%2048<cost)&&performance.now()-b.started>MAX_TIME_MS))throw new EditorError('SOLID_INSPECTION_LIMIT','实体几何检查超过计算上限，未完成检查，不能视为通过；请按独立产品拆分工程。');
}
function uniqueDirections(vectors:Vec3[]):Vec3[]{
 const result:Vec3[]=[],buckets=new Map<string,Vec3[]>();
 for(const vector of vectors){const len=Math.sqrt(length2(vector));if(len<1e-12)continue;const n=vector.map(v=>v/len) as Vec3;
  if(vectors.length<40){if(!result.some(v=>length2(cross(n,v))<1e-24))result.push(n);continue;}
  const dominant=n.reduce((i,v,j)=>Math.abs(v)>Math.abs(n[i])?j:i,0);if(n[dominant]<0)for(let i=0;i<3;i++)n[i]=-n[i];
  const key=n.map(v=>v.toFixed(12)).join(','),bucket=buckets.get(key)||[];
  // Quantization only locates potential duplicates; a cross-product check still decides.
  // Directions on bucket boundaries may be retained twice, which cannot hide a separating axis.
  if(!bucket.some(v=>length2(cross(n,v))<1e-24)){result.push(n);bucket.push(n);buckets.set(key,bucket);}
 }
 return result;
}
function prepare(part:Part):Solid{
 const signature=JSON.stringify([part.outline,part.holes,part.thickness,part.position,part.rotation]);
 const existing=cache.get(part);if(existing?.signature===signature)return existing.solid;
 if(!Number.isFinite(part.thickness)||part.thickness<=0||![...part.position,...part.rotation,...part.outline.flat(),...part.holes.flat(2)].every(Number.isFinite))throw new EditorError('SOLID_INVALID_GEOMETRY',`${part.code} 的实体坐标或板厚无效。`);
 if(part.outline.length+part.holes.reduce((n,h)=>n+h.length,0)>MAX_VERTICES)throw new EditorError('SOLID_INSPECTION_LIMIT',`${part.code} 超过 ${MAX_VERTICES} 个轮廓点，实体检查未完成。`);
 if([part.outline,...part.holes].some(ring=>ring.length>2000))throw new EditorError('SOLID_INSPECTION_LIMIT',`${part.code} 单条轮廓超过 2000 个点，实体检查未完成；请先简化轮廓。`);
 const quaternion=partQuaternion(part),normal=new THREE.Vector3(0,0,1).applyQuaternion(quaternion).toArray() as Vec3,box=emptyBox();
 const polygons=convexPolygons(part);if(polygons.length>MAX_CELLS)throw new EditorError('SOLID_INSPECTION_LIMIT',`${part.code} 的凸分解超过 ${MAX_CELLS} 个实体，检查未完成。`);
 const cells=polygons.map(poly=>{
  const vertices=[-part.thickness/2,part.thickness/2].flatMap(z=>poly.map(([x,y])=>new THREE.Vector3(x,y,z).applyQuaternion(quaternion).add(new THREE.Vector3(...part.position)).toArray() as Vec3));
  if(vertices.some(v=>v.some(n=>Math.abs(n)>1e8)))throw new EditorError('SOLID_INVALID_GEOMETRY',`${part.code} 的世界坐标超出实体检查支持范围。`);
  const n=poly.length,cellBox=emptyBox(),edges:Edge[]=[],edgeDirections:Vec3[]=[];
  for(let i=0;i<n;i++){const j=(i+1)%n;edges.push([vertices[i],vertices[j]],[vertices[i+n],vertices[j+n]],[vertices[i],vertices[i+n]]);edgeDirections.push(sub(vertices[j],vertices[i]));}
  vertices.forEach(p=>{expand(box,p);expand(cellBox,p);});
  return {vertices,box:cellBox,edges,ringSize:n,normals:uniqueDirections([normal,...edgeDirections.map(e=>cross(e,normal))]),directions:uniqueDirections([normal,...edgeDirections])};
 });
 if(!cells.length)throw new EditorError('SOLID_INVALID_GEOMETRY',`${part.code} 没有可检查的实体材料。`);
 const solid={part,box,cells};cache.set(part,{signature,solid});return solid;
}
function projection(cell:Cell,axis:Vec3,origin:Vec3):[number,number]{let min=Infinity,max=-Infinity;for(const p of cell.vertices){const v=dot(sub(p,origin),axis);min=Math.min(min,v);max=Math.max(max,v);}return[min,max];}
function axes(a:Cell,b:Cell):Vec3[]{
 if(a.normals.length+b.normals.length+a.directions.length*b.directions.length>50000)throw new EditorError('SOLID_INSPECTION_LIMIT','单对实体的精确分离轴超过计算上限，检查未完成；请先简化轮廓。');
 return uniqueDirections([...a.normals,...b.normals,...a.directions.flatMap(x=>b.directions.map(y=>cross(x,y)))]);
}
/** Complete polyhedral SAT: both face-normal sets and every edge cross product. */
function sat(a:Cell,b:Cell,budget:Budget):{overlap:boolean;depth:number;axis:Vec3|null}{
 let depth=Infinity,best:Vec3|null=null;const origin=a.vertices[0];
 for(const axis of axes(a,b)){limit(budget,true,a.vertices.length+b.vertices.length);const [amin,amax]=projection(a,axis,origin),[bmin,bmax]=projection(b,axis,origin),d=Math.min(amax-bmin,bmax-amin);
  if(d< -EPS)return{overlap:false,depth:0,axis};
  if(d<depth){depth=Math.max(0,d);best=axis;}
 }
 return{overlap:true,depth,axis:best};
}
function triangles(cell:Cell):[Vec3,Vec3,Vec3][]{
 if(cell.triangles)return cell.triangles;const {vertices:v,ringSize:n}=cell,out:[Vec3,Vec3,Vec3][]=[];
 for(let i=1;i<n-1;i++)out.push([v[0],v[i],v[i+1]],[v[n],v[n+i],v[n+i+1]]);
 for(let i=0;i<n;i++){const j=(i+1)%n;out.push([v[i],v[j],v[j+n]],[v[i],v[j+n],v[i+n]]);}return cell.triangles=out.filter(([a,b,c])=>length2(cross(sub(b,a),sub(c,a)))>1e-24);
}
function edgeDistance2(a:Edge,b:Edge):number{
 const d1=sub(a[1],a[0]),d2=sub(b[1],b[0]),r=sub(a[0],b[0]),aa=dot(d1,d1),e=dot(d2,d2),f=dot(d2,r);let s=0,t=0;
 const clamp=(x:number)=>Math.min(1,Math.max(0,x));
 if(aa<=EPS&&e<=EPS)return length2(r);
 if(aa<=EPS)t=clamp(f/e);
 else {const c=dot(d1,r);if(e<=EPS)s=clamp(-c/aa);else{const bb=dot(d1,d2),den=aa*e-bb*bb;if(den>EPS)s=clamp((bb*f-c*e)/den);t=(bb*s+f)/e;if(t<0){t=0;s=clamp(-c/aa);}else if(t>1){t=1;s=clamp((bb-c)/aa);}}}
 return length2([r[0]+s*d1[0]-t*d2[0],r[1]+s*d1[1]-t*d2[1],r[2]+s*d1[2]-t*d2[2]]);
}
/** For separated convex polyhedra a closest pair lies on vertex/face or edge/edge features. */
function distance2(a:Cell,b:Cell,budget:Budget):number{
 let best=Infinity;const triangle=new THREE.Triangle(),point=new THREE.Vector3(),nearest=new THREE.Vector3();
 for(const [source,target] of [[a,b],[b,a]])for(const face of triangles(target)){
  triangle.set(new THREE.Vector3(...face[0]),new THREE.Vector3(...face[1]),new THREE.Vector3(...face[2]));
  for(const v of source.vertices){limit(budget,true);triangle.closestPointToPoint(point.set(...v),nearest);best=Math.min(best,point.distanceToSquared(nearest));}
 }
 for(const x of a.edges)for(const y of b.edges){limit(budget,true);best=Math.min(best,edgeDistance2(x,y));}return best;
}
export interface SolidPairResult {intersects:boolean;penetrationMm:number;distanceMm:number;contact:boolean;axis:Vec3|null}
/** True material-to-material distance; holes and edge notches remain empty. Does not grant a connection. */
export function inspectSolidPair(a:Part,b:Part,options:{contactToleranceMm?:number}={}):SolidPairResult{
 const contactTolerance=options.contactToleranceMm??.2;if(!Number.isFinite(contactTolerance)||contactTolerance<0)throw new EditorError('SOLID_INVALID_OPTIONS','实体接触容差必须是非负有限数。');
 const aa=prepare(a),bb=prepare(b),budget=newBudget();let distanceSquared=Infinity,penetrationMm=0,axis:Vec3|null=null;
 for(const x of aa.cells)for(const y of bb.cells){limit(budget);const bound=boxDistance2(x.box,y.box);if(bound>distanceSquared+EPS)continue;
  const result=sat(x,y,budget);
  if(result.overlap){distanceSquared=0;if(result.depth>penetrationMm){penetrationMm=result.depth;axis=result.axis;}}
  else if(distanceSquared>0)distanceSquared=Math.min(distanceSquared,distance2(x,y,budget));
 }
 const distanceMm=Math.sqrt(distanceSquared);return{intersects:penetrationMm>SOLID_TOLERANCE_MM,penetrationMm,distanceMm,contact:distanceMm<=contactTolerance+EPS,axis};
}
export interface SolidIntersection {partA:string;partB:string;codeA:string;codeB:string;nameA:string;nameB:string;moduleA:string|null;moduleB:string|null;penetrationMm:number;axis:Vec3|null}
export interface SolidInspection {status:'passed'|'failed'|'error';pairs:SolidIntersection[];diagnostics:Diagnostic[];partCount:number;candidatePairCount:number;convexPairTests:number;toleranceMm:number;elapsedMs:number}
/** Deterministic millimetre-scale solid intersection check; hidden/locked/glued pieces are all checked. */
export function inspectSolidIntersections(project:Project):SolidInspection{
 const budget=newBudget(),result:SolidInspection={status:'passed',pairs:[],diagnostics:[],partCount:project.parts.length,candidatePairCount:0,convexPairTests:0,toleranceMm:SOLID_TOLERANCE_MM,elapsedMs:0};
 try{
  if(project.parts.length>MAX_PARTS)throw new EditorError('SOLID_INSPECTION_LIMIT',`实体检查最多支持 ${MAX_PARTS} 片，当前 ${project.parts.length} 片；检查未完成。`);
  if(project.parts.reduce((n,p)=>n+p.outline.length+p.holes.reduce((s,h)=>s+h.length,0),0)>MAX_VERTICES)throw new EditorError('SOLID_INSPECTION_LIMIT',`实体检查最多支持 ${MAX_VERTICES} 个轮廓点；检查未完成。`);
  const solids=project.parts.map(prepare);if(solids.reduce((n,s)=>n+s.cells.length,0)>MAX_CELLS)throw new EditorError('SOLID_INSPECTION_LIMIT',`实体凸分解超过 ${MAX_CELLS} 个，检查未完成。`);
  // Sweep-and-prune only rejects disjoint AABBs. Every remaining pair uses exact convex SAT.
  const ordered=[...solids].sort((a,b)=>a.box.min[0]-b.box.min[0]);
  for(let i=0;i<ordered.length;i++)for(let j=i+1;j<ordered.length;j++){
   const a=ordered[i],b=ordered[j];if(b.box.min[0]>=a.box.max[0]-SOLID_TOLERANCE_MM)break;if(!boxOverlap(a.box,b.box,SOLID_TOLERANCE_MM))continue;
   result.candidatePairCount++;let depth=0,axis:Vec3|null=null;
   for(const x of a.cells)for(const y of b.cells){limit(budget);if(!boxOverlap(x.box,y.box,SOLID_TOLERANCE_MM))continue;const pair=sat(x,y,budget);if(pair.overlap&&pair.depth>depth){depth=pair.depth;axis=pair.axis;}}
   if(depth>SOLID_TOLERANCE_MM){const pair:SolidIntersection={partA:a.part.id,partB:b.part.id,codeA:a.part.code,codeB:b.part.code,nameA:a.part.name,nameB:b.part.name,moduleA:a.part.moduleId,moduleB:b.part.moduleId,penetrationMm:depth,axis};result.pairs.push(pair);result.diagnostics.push({severity:'error',code:'SOLID_INTERSECTION',partId:a.part.id,relatedPartId:b.part.id,moduleId:a.part.moduleId??undefined,message:`${a.part.code}「${a.part.name}」与 ${b.part.code}「${b.part.name}」的材料实体穿模（凸单元穿透深度 ${depth.toFixed(3)} mm）。请调整位置或在实际轮廓中开孔／开槽；胶接和分组不能豁免实体碰撞。`});}
  }
  result.status=result.pairs.length?'failed':'passed';
 }catch(error){result.status='error';const e=error as {code?:string;message?:string};result.diagnostics.push({severity:'error',code:e.code||'SOLID_INSPECTION_ERROR',message:`实体穿模检查未完成：${e.message||String(error)}`});}
 result.convexPairTests=budget.cellPairs;result.elapsedMs=performance.now()-budget.started;return result;
}
export interface SolidSweepResult {intersects:boolean;firstT:number|null;lastT:number|null;intervals:{firstT:number;lastT:number}[]}
/** Continuous translation, t=0 at startOffset and t=1 at endOffset. Rotation remains the part's final rotation. */
export function sweepSolidPair(movingPart:Part,fixedPart:Part,startOffset:Vec3,endOffset:Vec3=[0,0,0]):SolidSweepResult{
 if(![...startOffset,...endOffset].every(Number.isFinite))throw new EditorError('SOLID_INVALID_OPTIONS','装配扫掠位移必须是有限数。');
 const a=prepare(movingPart),b=prepare(fixedPart),delta=sub(endOffset,startOffset),budget=newBudget(),intervals:SolidSweepResult['intervals']=[];
 for(const x of a.cells)for(const y of b.cells){limit(budget);const swept=emptyBox();for(const v of [x.box.min,x.box.max]){expand(swept,add(v,startOffset));expand(swept,add(v,endOffset));}if(!boxOverlap(swept,y.box,SOLID_TOLERANCE_MM))continue;
  let enter=0,leave=1;const origin=x.vertices[0];
  for(const axis of axes(x,y)){limit(budget,true,x.vertices.length+y.vertices.length);const [amin,amax]=projection(x,axis,origin),[bmin,bmax]=projection(y,axis,origin),offset=dot(startOffset,axis),speed=dot(delta,axis),low=bmin+SOLID_TOLERANCE_MM-(amax+offset),high=bmax-SOLID_TOLERANCE_MM-(amin+offset);
   if(Math.abs(speed)<EPS){if(low>=0||high<=0){enter=1;leave=0;break;}}
   else {const ta=low/speed,tb=high/speed;enter=Math.max(enter,Math.min(ta,tb));leave=Math.min(leave,Math.max(ta,tb));if(enter>=leave)break;}
  }
  if(enter<leave&&leave>0&&enter<1)intervals.push({firstT:Math.max(0,enter),lastT:Math.min(1,leave)});
 }
 intervals.sort((a,b)=>a.firstT-b.firstT);const merged:typeof intervals=[];
 for(const interval of intervals){const prev=merged.at(-1);if(prev&&interval.firstT<=prev.lastT+EPS)prev.lastT=Math.max(prev.lastT,interval.lastT);else merged.push({...interval});}
 return{intersects:merged.length>0,firstT:merged[0]?.firstT??null,lastT:merged.at(-1)?.lastT??null,intervals:merged};
}
