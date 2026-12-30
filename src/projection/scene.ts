import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {createPartGeometry,partQuaternion} from '../core/geometry'
import type {Part,Vec2,Vec3} from '../core/types'
import type {Plan,Ring,Pose} from './types'

export function projectionScene(host:HTMLElement,place:(point:Vec2,face:'front'|'back')=>void){
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(36,1,.01,10000)
 const canvas=host.ownerDocument.createElement('canvas')
 const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
 renderer.setPixelRatio(Math.min(1.75,devicePixelRatio))
 host.append(canvas)
 camera.up.set(0,0,1)
 const orbit=new OrbitControls(camera,canvas)
 const source=new T.Group(),model=new T.Group(),guides=new T.Group()
 const key=new T.DirectionalLight(0xfff5dc,2.25)
 key.position.set(35,-65,100)
 scene.add(key,new T.HemisphereLight(0xfffcf4,0x637189,1.6),model,source,guides)
 let current='',relative:Pose|undefined,preview:Plan|undefined,offset=new T.Vector3(),scale=80,displaced=0,alpha=.48,live=true
 const render=()=>{if(live)renderer.render(scene,camera)}
 const resize=()=>{
  const w=host.clientWidth,h=host.clientHeight
  if(!w||!h)return
  renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();render()
 }
 const observer=new ResizeObserver(resize)
 observer.observe(host)
 orbit.addEventListener('change',render)
 const clean=(group:T.Group)=>{
  group.traverse(item=>{
   if(item instanceof T.Mesh||item instanceof T.Line){item.geometry.dispose();item.material.dispose()}
  })
  group.clear()
 }
 function view(mode='fit'){
  const side=current.endsWith(':back')?-1:1
  const axis=preview?.slots[0]?.insertion
  // Keep a clear view of the two faces even when the tab row is rotated in plane.
  const n=axis?Math.hypot(axis[0],axis[1]):0
  const u=n>1e-5?axis![0]/n:0,v=n>1e-5?axis![1]/n:1
  const dir=mode==='front'?[0,-.00001,side]:mode==='side'?[v,-u,.001]:[.76*v+1.45*u,-.76*u+1.45*v,1.08*side]
  const box=new T.Box3().setFromObject(model)
  if(source.visible)box.expandByObject(source)
  const aim=box.getCenter(new T.Vector3())
  scale=Math.max(10,box.getSize(new T.Vector3()).length())
  orbit.target.copy(aim)
  const forward=new T.Vector3(...dir).normalize()
  const right=new T.Vector3().crossVectors(camera.up,forward).normalize(),up=new T.Vector3().crossVectors(forward,right)
  const half=box.getSize(new T.Vector3()).multiplyScalar(.5),tan=Math.tan(T.MathUtils.degToRad(camera.fov/2))
  let distance=0
  for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1]){
   const corner=new T.Vector3(x*half.x,y*half.y,z*half.z)
   const radius=Math.max(Math.abs(corner.dot(right))/Math.max(camera.aspect,.1),Math.abs(corner.dot(up)))
   distance=Math.max(distance,corner.dot(forward)+1.12*radius/tan)
  }
  camera.position.copy(aim).addScaledVector(forward,distance)
  camera.near=Math.max(.001,scale/1e5);camera.far=scale*100;camera.updateProjectionMatrix()
  orbit.update();render()
 }
 const mesh=(part:Part,parent:T.Group,color:number,transparent:boolean)=>{
  const geom=createPartGeometry(part)
  const mat=new T.MeshStandardMaterial({color,roughness:.78,side:T.DoubleSide,transparent,opacity:transparent?alpha:1,depthWrite:!transparent})
  const obj=new T.Mesh(geom,mat)
  const edge=new T.LineSegments(new T.EdgesGeometry(geom,25),new T.LineBasicMaterial({color:transparent?0x98b5cc:0x885c38,transparent,opacity:transparent?.65:1}))
  parent.add(obj,edge)
  return obj
 }
 const loop=(ring:Ring,z:number,color:number,parent:T.Group)=>{
  const geometry=new T.BufferGeometry().setFromPoints(ring.map(v=>new T.Vector3(...v,z)))
  const line=new T.LineLoop(geometry,new T.LineBasicMaterial({color,depthTest:false,transparent:true,opacity:.97}))
  line.renderOrder=5
  parent.add(line)
 }
 let hostMesh:T.Mesh|undefined
 canvas.ondblclick=e=>{
  if(!hostMesh)return
  const rect=canvas.getBoundingClientRect(),ray=new T.Raycaster()
  ray.setFromCamera(new T.Vector2((e.clientX-rect.left)*2/rect.width-1,1-(e.clientY-rect.top)*2/rect.height),camera)
  const hit=ray.intersectObject(hostMesh,false)[0]
  if(hit?.face&&Math.abs(hit.face.normal.z)>.99)place([hit.point.x,hit.point.y],hit.face.normal.z>0?'front':'back')
 }
 function slide(fraction:number){
  displaced=fraction
  if(relative)source.position.fromArray(relative.position).addScaledVector(offset,fraction)
  render()
 }
 function refresh(a:Part,b:Part,plan?:Plan,marks:{points:Vec3[];color?:string}[]=[]){
  clean(source);clean(model);clean(guides);preview=plan
  for(const mark of marks){
   const color=/^#[a-fA-F0-9]{6}$/.test(mark.color??'')?mark.color:'#8de9ff'
   const line=new T.Line(new T.BufferGeometry().setFromPoints(mark.points.map(p=>new T.Vector3(...p))),new T.LineBasicMaterial({color,transparent:true,depthTest:false}))
   line.renderOrder=6;guides.add(line)
  }
  relative=plan?.relative
  hostMesh=mesh(plan?.cuttable?{...b,...plan.after}:b,model,0x80a4c5,true)
  mesh(a,source,0xdeab77,false)
  source.visible=!!relative
  if(relative&&plan){
   source.quaternion.copy(partQuaternion(relative))
   offset.fromArray(plan.offset).applyQuaternion(partQuaternion(b).invert())
   for(const s of plan.slots){
    for(const z of [-1,1])loop(s.feature.outline,z*a.thickness/2,0x5fe4ff,source)
    for(const cut of s.cuts)for(const z of [-1,1])loop(cut,z*b.thickness/2,plan.cuttable?0x64eeaf:0xff7767,model)
    for(const r of s.entry)loop(r,(s.face==='front'?1:-1)*b.thickness/2,0x63d5ff,model)
    for(const r of s.exit)loop(r,(s.face==='front'?-1:1)*b.thickness/2,0xc792ff,model)
   }
   source.position.fromArray(relative.position)
  }
  const insertion=plan?.slots[0]?.insertion
  const id=a.id+':'+b.id+':'+(insertion?.slice(0,2).map(x=>x.toFixed(3)).join(',')??'')+':'+(plan?.slots[0]?.face??'')
  if(id!==current){
   current=id
   resize();view()
  }
  slide(displaced)
 }
 function opacity(value:number){
  alpha=value
  if(hostMesh)(hostMesh.material as T.Material).opacity=alpha
  render()
 }
 return {view,slide,opacity,refresh,dispose(){
  live=false;observer.disconnect();orbit.removeEventListener('change',render);orbit.dispose()
  clean(source);clean(model);clean(guides);renderer.dispose();renderer.forceContextLoss();canvas.remove()
 }}
}
