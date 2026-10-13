import {localToWorld} from '../core/geometry';
import type {Part,Project,Vec3} from '../core/types';
import {isCamPhysicalPreparationCurrent,type CamPhysicalPreparation,type CamPhysicalState} from './g2-cam-physical-preparation';
import {createCamMaterialBoundaries,queryCamMaterialContacts,queryCamTrialMaterialContacts,certifyCamMaterialInterval,type CamBoundaryContact,type CamMaterialBoundaryRegistry} from './g2-cam-material-boundaries';
import {compileMovingBoardBoundary,rebaseMovingBoardBoundaries,boardPointFrame,certifyMovingBoardAnalyticPath,type MovingBoardBoundary,type MixedBoundaryPose} from './mixed-board-boundaries';
import {boardMotionPointBounds} from './board-motion-bounds';
import {coordinateExpression as expression,compileBoardCoordinatePath,sampleBoardCoordinatePath,boundBoardCoordinatePath,type BoardCoordinatePath,type CoordinateExpression} from './board-coordinate-path';

/** Geometric evidence only. It never authorizes a force operator. A stepper
 * must privately bind its actual first reaction, unmodified drift, complete
 * ground certificate and second half-kick before using continuous force. */
export interface CamContinuationRegistry {kind:'actual-cam-continuation-geometry';sourceDigest:string;sourcePartIds:readonly string[];physicalPassed:false}
export interface CamFiniteContactFeature {
  ownerPartId:string;incidentPartId:string;ownerBodyId:string;incidentBodyId:string;
  ownerEdgeIndex:number;incidentVertexIndex:number;ownerSide:'a'|'b';
  edgeStart:Vec3;edgeEnd:Vec3;normalInitialFrame:Vec3;incidentParticle:Vec3;
  faceMinimumZ:number;faceMaximumZ:number;positionRoundoffMm:number;normalRoundoff:number;
}
export interface CamContinuationWitness {
  kind:'actual-cam-finite-feature-witness';sourceDigest:string;state:Readonly<CamPhysicalState>;
  contact:Readonly<CamBoundaryContact>;features:readonly CamFiniteContactFeature[];physicalPassed:false;
}
type Body=CamPhysicalPreparation['rigidBodies'][number];
type RegistryData={source:CamPhysicalPreparation;material:CamMaterialBoundaryRegistry;boundaries:MovingBoardBoundary[];relative:Map<string,MovingBoardBoundary[]>;bodies:Map<string,Body>;parts:Map<string,Part>};
const registries=new WeakMap<CamContinuationRegistry,RegistryData>();
const witnesses=new WeakMap<CamContinuationWitness,{registry:CamContinuationRegistry;data:RegistryData}>();
const decisions=new WeakMap<object,{registry:CamContinuationRegistry;data:RegistryData}>();
const normalAdmissionMm=1e-8,velocityTolerance=1e-9;
const q=(s:CamPhysicalState)=>[s.camAngleDeltaRad,s.followerDisplacementMm,s.rollerAngleDeltaRad];
const dot=(a:readonly number[],b:readonly number[])=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const sub=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
function freeze<T>(value:T):T{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
function lookup(project:Project,registry:CamContinuationRegistry){const data=registries.get(registry);if(!data||!isCamPhysicalPreparationCurrent(project,data.source))throw new Error('Cam continuation geometry requires its fresh live actual source capability.');return data;}
function finite(values:readonly number[],length:number){return Array.isArray(values)&&values.length===length&&Array.from(values).every(Number.isFinite);}
function angle(body:Body,state:CamPhysicalState){const values=q(state);return body.motion.operations.reduce((sum,op)=>sum+(op.kind==='rotate-z'?op.direction*values[op.coordinate]:0),0);}
function turn(point:Vec3,a:number):Vec3{return[Math.cos(a)*point[0]-Math.sin(a)*point[1],Math.sin(a)*point[0]+Math.cos(a)*point[1],point[2]];}

export function createCamContinuationGeometry(project:Project,source:CamPhysicalPreparation):CamContinuationRegistry{
  if(!isCamPhysicalPreparationCurrent(project,source)||!source.sourceDigest||!source.contactSource)throw new Error('Cam continuation needs the original independent source preparation.');
  const boundaries=source.rigidBodies.flatMap(body=>body.parts.map(part=>compileMovingBoardBoundary(body.id,part,{kind:'chain',coordinateUnits:body.motion.coordinateUnits,operations:body.motion.operations}))),registry:CamContinuationRegistry=freeze({kind:'actual-cam-continuation-geometry',sourceDigest:source.sourceDigest,sourcePartIds:[...source.sourcePartIds],physicalPassed:false});
  registries.set(registry,{source,material:createCamMaterialBoundaries(project,source),boundaries,relative:new Map(),bodies:new Map(source.rigidBodies.map(body=>[body.id,body])),parts:new Map(source.rigidBodies.flatMap(body=>body.parts.map(part=>[part.id,part] as const)))});return registry;
}

/** Recover the finite EXTERIOR face and the other board's extruded polygon
 * vertex containing the query's real anchors. No query index, nominal cam
 * phase, circle normal, ideal lift or no-slip ratio is a persistent feature. */
function features(data:RegistryData,state:CamPhysicalState,row:CamBoundaryContact):CamFiniteContactFeature[]{
  const result:CamFiniteContactFeature[]=[];
  for(const side of['a','b'] as const){
    const ownerId=side==='a'?row.partA:row.partB,incidentId=side==='a'?row.partB:row.partA,owner=data.parts.get(ownerId)!,incident=data.parts.get(incidentId)!,ownerBody=data.bodies.get(side==='a'?row.bodyA:row.bodyB)!,incidentBody=data.bodies.get(side==='a'?row.bodyB:row.bodyA)!,anchor=(side==='a'?row.pointA:row.pointB).pointInitialFrameMm,particle=(side==='a'?row.pointB:row.pointA).pointInitialFrameMm;
    const ring=owner.outline.map(xy=>localToWorld(owner,[xy[0],xy[1],0])),other=incident.outline.map(xy=>localToWorld(incident,[xy[0],xy[1],0])),origin=ring[0],area=ring.reduce((sum,p,i)=>{const next=ring[(i+1)%ring.length];return sum+(p[0]-origin[0])*(next[1]-origin[1])-(p[1]-origin[1])*(next[0]-origin[0]);},0),orientation=Math.sign(area);
    if(!orientation)continue;let scale=1;for(const points of[ring,other,[anchor,particle]])for(const point of points)for(const value of point)scale=Math.max(scale,Math.abs(value));const positionRoundoffMm=512*Number.EPSILON*scale;
    const vertices=other.flatMap((p,index)=>Math.hypot(p[0]-particle[0],p[1]-particle[1])<=positionRoundoffMm?[index]:[]);if(!vertices.length)continue;
    for(let index=0;index<ring.length;index++){
      const a=ring[index],b=ring[(index+1)%ring.length],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);if(!(length>0))continue;
      const tangent:Vec3=[dx/length,dy/length,0],normal:Vec3=[orientation*dy/length,-orientation*dx/length,0],relative=sub(anchor,a),along=dot(relative,tangent),distance=Math.abs(dot(relative,normal));if(distance>positionRoundoffMm||along<0||along>length)continue;
      const normalRoundoff=512*Number.EPSILON*Math.max(1,scale/length);if(normalRoundoff>=1e-6)continue;const posedNormal=turn(normal,angle(ownerBody,state)),given=row.normalFrameAtoB.map(v=>v*(side==='a'?1:-1));if(Math.hypot(...posedNormal.map((v,i)=>v-given[i]))>normalRoundoff)continue;
      const corners=[owner.outline[index],owner.outline[(index+1)%ring.length]].flatMap(xy=>[-owner.thickness/2,owner.thickness/2].map(z=>localToWorld(owner,[xy[0],xy[1],z]))),faceMinimumZ=Math.min(...corners.map(p=>p[2])),faceMaximumZ=Math.max(...corners.map(p=>p[2]));
      if(anchor[2]<faceMinimumZ-positionRoundoffMm||anchor[2]>faceMaximumZ+positionRoundoffMm)continue;
      for(const vertex of vertices){const xy=incident.outline[vertex],z=([-incident.thickness/2,incident.thickness/2].map(z=>localToWorld(incident,[xy[0],xy[1],z])[2]));if(particle[2]<Math.min(...z)-positionRoundoffMm||particle[2]>Math.max(...z)+positionRoundoffMm)continue;
        result.push({ownerPartId:ownerId,incidentPartId:incidentId,ownerBodyId:ownerBody.id,incidentBodyId:incidentBody.id,ownerEdgeIndex:index,incidentVertexIndex:vertex,ownerSide:side,edgeStart:[...a],edgeEnd:[...b],normalInitialFrame:normal,incidentParticle:[...particle],faceMinimumZ,faceMaximumZ,positionRoundoffMm,normalRoundoff});}
    }
  }
  return result;
}

/** Each returned object is bound to this exact fresh source and query. Copies
 * and caller-fabricated anchor/feature records are not accepted later. */
export function captureCamContinuationWitnesses(project:Project,registry:CamContinuationRegistry,state:CamPhysicalState,base?:Pick<MixedBoundaryPose,'positionWorldMm'|'rotationWorld'>):CamContinuationWitness[]{
  return capture(project,registry,state,base,false);
}
/** Unconsumed nonlinear force iterates may be on either side of the contact
 * plane. These are real finite-feature observations, never accepted poses.
 * The continuation certificate still requires the complete material path;
 * a trial witness cannot turn penetrating geometry into an accepted drift. */
export function captureCamTrialContinuationWitnesses(project:Project,registry:CamContinuationRegistry,state:CamPhysicalState,base?:Pick<MixedBoundaryPose,'positionWorldMm'|'rotationWorld'>):CamContinuationWitness[]{
  return capture(project,registry,state,base,true);
}
function capture(project:Project,registry:CamContinuationRegistry,state:CamPhysicalState,base:Pick<MixedBoundaryPose,'positionWorldMm'|'rotationWorld'>|undefined,trial:boolean):CamContinuationWitness[]{
  const data=lookup(project,registry),query=trial?queryCamTrialMaterialContacts(project,data.material,state,normalAdmissionMm,base):queryCamMaterialContacts(project,data.material,state,normalAdmissionMm,base);
  return (trial?[...query.contacts,...query.penetrating]:query.contacts).filter(row=>row.kind==='cam-roller'&&row.gapMm>=(trial?-normalAdmissionMm:-1e-10)&&row.gapMm<=normalAdmissionMm).map(row=>{
    const witness:CamContinuationWitness=freeze({kind:'actual-cam-finite-feature-witness',sourceDigest:registry.sourceDigest,state:{...state},contact:structuredClone(row),features:features(data,state,row),physicalPassed:false});witnesses.set(witness,{registry,data});return witness;
  });
}

export interface CamContinuationEvidenceInput {
  previous:CamContinuationWitness;current:CamContinuationWitness;
  previousNormalImpulseKgMmPerSec:number;impulseRoundoffKgMmPerSec:number;
  driftVelocity:readonly number[];freeSecondVelocity:readonly number[];
}

/** No force/energy result is fabricated here. The supplied velocities and
 * reaction remain caller data until a private integrator binds its OWN exact
 * records. This certificate covers only the affine path between the witnesses;
 * it MUST NOT be borrowed for a different pre-repair drift or repair sweep. */
export function certifyCamContactContinuationGeometry(project:Project,registry:CamContinuationRegistry,input:CamContinuationEvidenceInput){
  const data=lookup(project,registry),a=witnesses.get(input.previous),b=witnesses.get(input.current),reject=(reason:string)=>({status:'rejected' as const,geometryPassed:false as const,physicalPassed:false as const,requiresUnrepairedDrift:true as const,reason});
  if(!a||!b||a.registry!==registry||b.registry!==registry||a.data!==data||b.data!==data)return reject('Copied, foreign or fabricated actual-feature witness.');
  if(!finite(input.driftVelocity,9)||!finite(input.freeSecondVelocity,9)||![input.previousNormalImpulseKgMmPerSec,input.impulseRoundoffKgMmPerSec].every(Number.isFinite)||input.impulseRoundoffKgMmPerSec<0)return reject('Invalid actual reaction or complete nine-coordinate velocities.');
  if(!(input.previousNormalImpulseKgMmPerSec>input.impulseRoundoffKgMmPerSec))return reject('No resolved prior positive normal reaction.');
  const previous=input.previous,current=input.current;if(previous.contact.partA!==current.contact.partA||previous.contact.partB!==current.contact.partB)return reject('Different actual cam/roller material pair.');
  const oldNormalVelocity=dot(previous.contact.normalJacobian,input.driftVelocity),newNormalVelocity=dot(current.contact.normalJacobian,input.driftVelocity),freeNormalVelocity=dot(current.contact.normalJacobian,input.freeSecondVelocity);
  if(Math.abs(oldNormalVelocity)>velocityTolerance)return reject('Previous actual contact was not tangent within the original velocity threshold.');if(!(freeNormalVelocity<-velocityTolerance))return reject('Actual free force permits separation; a continued compressive force is not certified.');
  const shared=previous.features.flatMap(old=>current.features.filter(now=>now.ownerPartId===old.ownerPartId&&now.incidentPartId===old.incidentPartId&&now.ownerEdgeIndex===old.ownerEdgeIndex&&now.incidentVertexIndex===old.incidentVertexIndex).map(now=>({old,now})));if(!shared.length)return reject('The original finite edge / extruded vertex feature changed.');
  const from=q(previous.state),to=q(current.state);let interval:undefined|{ownerPartId:string;incidentPartId:string;ownerEdgeIndex:number;incidentVertexIndex:number;normalLowerBoundMm:number;normalUpperBoundMm:number;tangentLowerBoundMm:number;tangentUpperBoundMm:number;edgeLengthMm:number;minimumZMm:number;maximumZMm:number;curveErrorMm:number;positionRoundoffMm:number;certifiedFeatureIntervals:number};
  for(const{old,now}of shared){
    const roundoff=Math.max(old.positionRoundoffMm,now.positionRoundoffMm);if(Math.hypot(...sub(old.edgeStart,now.edgeStart))>roundoff||Math.hypot(...sub(old.edgeEnd,now.edgeEnd))>roundoff||Math.hypot(...sub(old.incidentParticle,now.incidentParticle))>roundoff)continue;
    let relative=data.relative.get(old.ownerBodyId);if(!relative){relative=rebaseMovingBoardBoundaries(data.boundaries,old.ownerBodyId,data.source.coordinateUnits);data.relative.set(old.ownerBodyId,relative);}const incident=relative.find(boundary=>boundary.part.id===old.incidentPartId)!;
    if(incident.motion.kind!=='chain'&&incident.motion.kind!=='fixed')continue;
    const edge=sub(old.edgeEnd,old.edgeStart),length=Math.hypot(edge[0],edge[1]),tangent:Vec3=[edge[0]/length,edge[1]/length,0],pending=[{a:from,b:to,depth:0}];
    let nmin=Infinity,nmax=-Infinity,tmin=Infinity,tmax=-Infinity,zmin=Infinity,zmax=-Infinity,curveError=0,certifiedFeatureIntervals=0,proved=true;
    // Subdivide this same observed geometric path when one isotropic chord
    // bound is too loose. This does not rerun physics, change h, add samples
    // in place of a proof, or enlarge the original contact/velocity budgets.
    while(pending.length){
      const segment=pending.pop()!,p0=boardPointFrame(incident.motion,old.incidentParticle,segment.a),p1=boardPointFrame(incident.motion,old.incidentParticle,segment.b),bound=boardMotionPointBounds(data.source.coordinateUnits,incident.motion.kind==='chain'?incident.motion.operations:[],old.incidentParticle,segment.a,segment.b),error=bound.chordDeviationMm+roundoff,r0=sub(p0,old.edgeStart),r1=sub(p1,old.edgeStart),n0=dot(r0,old.normalInitialFrame),n1=dot(r1,old.normalInitialFrame),t0=dot(r0,tangent),t1=dot(r1,tangent);
      const loN=Math.min(n0,n1)-error,hiN=Math.max(n0,n1)+error,loT=Math.min(t0,t1)-error,hiT=Math.max(t0,t1)+error,loZ=Math.min(p0[2],p1[2])-error,hiZ=Math.max(p0[2],p1[2])+error;
      if(![loN,hiN,loT,hiT,loZ,hiZ,length].every(Number.isFinite)){proved=false;break;}
      if(loN>=-normalAdmissionMm&&hiN<=normalAdmissionMm&&loT>=0&&hiT<=length&&loZ>=old.faceMinimumZ&&hiZ<=old.faceMaximumZ){
        nmin=Math.min(nmin,loN);nmax=Math.max(nmax,hiN);tmin=Math.min(tmin,loT);tmax=Math.max(tmax,hiT);zmin=Math.min(zmin,loZ);zmax=Math.max(zmax,hiZ);curveError=Math.max(curveError,bound.chordDeviationMm);certifiedFeatureIntervals++;continue;
      }
      if(segment.depth>=8||Math.min(n0,n1)<-normalAdmissionMm-roundoff||Math.max(n0,n1)>normalAdmissionMm+roundoff){proved=false;break;}
      const middle=segment.a.map((value,i)=>value+(segment.b[i]-value)/2);pending.push({a:middle,b:segment.b,depth:segment.depth+1},{a:segment.a,b:middle,depth:segment.depth+1});
    }
    if(!proved)continue;
    interval={ownerPartId:old.ownerPartId,incidentPartId:old.incidentPartId,ownerEdgeIndex:old.ownerEdgeIndex,incidentVertexIndex:old.incidentVertexIndex,normalLowerBoundMm:nmin,normalUpperBoundMm:nmax,tangentLowerBoundMm:tmin,tangentUpperBoundMm:tmax,edgeLengthMm:length,minimumZMm:zmin,maximumZMm:zmax,curveErrorMm:curveError,positionRoundoffMm:roundoff,certifiedFeatureIntervals};break;
  }
  if(!interval)return reject('No same real finite face contains the original incident material particle through the entire independent rad/mm/rad path.');
  const material=certifyCamMaterialInterval(project,data.material,previous.state,current.state);if(material.status!=='passed')return{...reject('The complete original thick/holed material path is not certified.'),material};
  const decision=freeze({status:'certified' as const,geometryPassed:true as const,physicalPassed:false as const,requiresUnrepairedDrift:true as const,sourceDigest:registry.sourceDigest,sourcePartIds:[...registry.sourcePartIds],from:previous.state,to:current.state,normalAdmissionMm,velocityToleranceMmPerSec:velocityTolerance,interval,material,previousNormalImpulseKgMmPerSec:input.previousNormalImpulseKgMmPerSec,oldNormalVelocity,newNormalVelocity,freeNormalVelocity,
    scope:'Same actual exterior finite face and extruded incident vertex, independently transformed cam/lift/roller coordinates, analytic relative-frame whole-path B2 bounds and the full original holed/thick material certificate. Source-bound geometry only: not a solver capability, pre-repair path proof, ground certificate, impact chronology, force/energy result or production pass.'});decisions.set(decision,{registry,data});return decision;
}

export function isCamContinuationGeometryCurrent(project:Project,registry:CamContinuationRegistry,decision:object){const record=decisions.get(decision);return Boolean(record&&record.registry===registry&&record.data===registries.get(registry)&&isCamPhysicalPreparationCurrent(project,record.data.source));}

export interface CamFiniteFaceCoordinatePath {
  kind:'actual-cam-finite-face-coordinate-path';sourceDigest:string;sourcePartIds:readonly string[];
  coordinatePath:BoardCoordinatePath;feature:Readonly<CamFiniteContactFeature>;startFollowerCorrectionMm:number;
  finiteFeatureIntervals:number;physicalPassed:false;
}
const finitePaths=new WeakMap<CamFiniteFaceCoordinatePath,{registry:CamContinuationRegistry;data:RegistryData}>();
/** Exact local differential of the same cut-plane equation used by the curve
 * compiler. Two free angles remain; this relation may constrain the guide only
 * while a dynamics operator separately verifies a compressive contact. */
export function evaluateCamFiniteFaceCoordinates(project:Project,registry:CamContinuationRegistry,previous:CamContinuationWitness,camAngleRad:number,rollerAngleRad:number,featureIndex=0){
  const data=lookup(project,registry),record=witnesses.get(previous),feature=previous.features[featureIndex];
  if(!record||record.registry!==registry||record.data!==data||!Number.isSafeInteger(featureIndex)||featureIndex<0||!feature)throw new Error('Finite-face differential needs a live original feature.');
  if(!Number.isFinite(camAngleRad)||!Number.isFinite(rollerAngleRad))throw new Error('Finite-face angles must be finite.');
  const owner=data.bodies.get(feature.ownerBodyId)!,incident=data.bodies.get(feature.incidentBodyId)!,ownerCam=owner.role==='cam',direction=data.source.coordinates[2].axisFrameUnit[2];
  if(!(ownerCam&&incident.role==='roller'||owner.role==='roller'&&incident.role==='cam'))throw new Error('Finite-face differential needs a real cam/roller pair.');
  const a=ownerCam?camAngleRad:direction*rollerAngleRad,b=ownerCam?direction*rollerAngleRad:camAngleRad,ownerPivot=ownerCam?data.source.camAxisFrameMm!:data.source.rollerPinFrameMm!,incidentPivot=ownerCam?data.source.rollerPinFrameMm!:data.source.camAxisFrameMm!,shift=ownerCam?1:-1,guide=data.source.guideAxisFrameUnit!;
  const n=turn(feature.normalInitialFrame,a),jn:Vec3=[-n[1],n[0],0],delta=sub(incidentPivot,ownerPivot),edge=sub(feature.edgeStart,ownerPivot),r=turn(sub(feature.incidentParticle,incidentPivot),b),jr:Vec3=[-r[1],r[0],0];
  const denominator=shift*dot(n,guide);if(denominator===0)throw new Error('The real cut plane cannot determine guide displacement at this angle.');
  const numerator=dot(feature.normalInitialFrame,edge)-dot(n,delta)-dot(n,r),lift=numerator/denominator,dx=shift*dot(jn,guide),nx=-dot(jn,delta)-dot(jn,r),nz=-dot(n,jr);
  const yx=(nx-dx*lift)/denominator,yz=nz/denominator,yxx=(dot(n,delta)+dot(n,r)+denominator*lift-2*dx*yx)/denominator,yxz=(-dot(jn,jr)-dx*yz)/denominator,yzz=dot(n,r)/denominator;
  const gradient=ownerCam?[yx,direction*yz]:[yz,direction*yx],hessian=ownerCam?[[yxx,direction*yxz],[direction*yxz,yzz]]:[[yzz,direction*yxz],[direction*yxz,yxx]];
  const local=turn([delta[0]+r[0]+shift*guide[0]*lift,delta[1]+r[1]+shift*guide[1]*lift,0],-a),edgeVector=sub(feature.edgeEnd,feature.edgeStart),length=Math.hypot(edgeVector[0],edgeVector[1]),along=((local[0]-edge[0])*edgeVector[0]+(local[1]-edge[1])*edgeVector[1])/length,z=feature.incidentParticle[2]+shift*guide[2]*lift,limits=data.source.coordinates[1].limits!;
  if(![lift,...gradient,...hessian.flat(),along,z].every(Number.isFinite))throw new Error('Finite-face coordinates or derivatives cannot be represented.');
  return{state:{camAngleDeltaRad:camAngleRad,followerDisplacementMm:lift,rollerAngleDeltaRad:rollerAngleRad},liftGradientMmPerRad:gradient,liftHessianMmPerRad2:hessian,
    // g is invariant under the common rigid base transform. Derive its
    // covector from the SAME exact cut-plane equation as the mass embedding;
    // subtracting two rounded coincident anchors would add false base torque.
    normalJacobian:[0,0,0,0,0,0,-denominator*gradient[0],denominator,-denominator*gradient[1]],
    finiteFaceInside:along>=0&&along<=length&&z>=feature.faceMinimumZ&&z<=feature.faceMaximumZ&&lift>=limits[0]&&lift<=limits[1],alongMm:along,edgeLengthMm:length,sourceDigest:registry.sourceDigest,physicalPassed:false as const};
}
/** Parametrize ONE real active face/vertex contact, with independently chosen
 * cam and roller angles. The guide displacement solves that actual plane
 * equation. This is not a lift recipe, no-slip roller law, binding joint or
 * authority to keep an unloading contact closed. A dynamics caller must prove
 * compressive force, chronology and work separately before consuming it. */
export function createCamFiniteFaceCoordinatePath(project:Project,registry:CamContinuationRegistry,previous:CamContinuationWitness,toCamAngleRad:number,toRollerAngleRad:number,featureIndex=0):CamFiniteFaceCoordinatePath{
  const data=lookup(project,registry),record=witnesses.get(previous);
  if(!record||record.registry!==registry||record.data!==data)throw new Error('Finite-face path needs the live original contact witness.');
  if(!Number.isFinite(toCamAngleRad)||!Number.isFinite(toRollerAngleRad)||!Number.isSafeInteger(featureIndex)||featureIndex<0||!previous.features[featureIndex])throw new Error('Finite-face path needs actual angles and an existing finite feature.');
  const feature=previous.features[featureIndex],owner=data.bodies.get(feature.ownerBodyId)!,incident=data.bodies.get(feature.incidentBodyId)!;
  if(!((owner.role==='cam'&&incident.role==='roller')||(owner.role==='roller'&&incident.role==='cam')))throw new Error('Only a real cam/roller finite feature can supply this coordinate path.');
  const e=expression,c=e.constant,t=e.parameter(),scaled=(k:number,a:CoordinateExpression)=>e.multiply(c(k),a),minus=(a:CoordinateExpression,b:CoordinateExpression)=>e.add(a,e.negate(b));
  const cam=e.add(c(previous.state.camAngleDeltaRad),scaled(toCamAngleRad-previous.state.camAngleDeltaRad,t)),roller=e.add(c(previous.state.rollerAngleDeltaRad),scaled(toRollerAngleRad-previous.state.rollerAngleDeltaRad,t));
  const rollerDirection=data.source.coordinates[2].axisFrameUnit[2],ownerCam=owner.role==='cam',ownerAngle=ownerCam?cam:scaled(rollerDirection,roller),incidentAngle=ownerCam?scaled(rollerDirection,roller):cam;
  const ownerPivot=ownerCam?data.source.camAxisFrameMm!:data.source.rollerPinFrameMm!,incidentPivot=ownerCam?data.source.rollerPinFrameMm!:data.source.camAxisFrameMm!,shift=ownerCam?1:-1,guide=data.source.guideAxisFrameUnit!;
  const normal=feature.normalInitialFrame,axisDelta=sub(incidentPivot,ownerPivot),edge=sub(feature.edgeStart,ownerPivot),particle=sub(feature.incidentParticle,incidentPivot),relativeAngle=minus(incidentAngle,ownerAngle),cos=e.cos(ownerAngle),sin=e.sin(ownerAngle),relativeCos=e.cos(relativeAngle),relativeSin=e.sin(relativeAngle);
  const nx=minus(scaled(normal[0],cos),scaled(normal[1],sin)),ny=e.add(scaled(normal[0],sin),scaled(normal[1],cos));
  const relativeParticleX=minus(scaled(particle[0],relativeCos),scaled(particle[1],relativeSin)),relativeParticleY=e.add(scaled(particle[0],relativeSin),scaled(particle[1],relativeCos));
  const axisDot=e.add(scaled(axisDelta[0],nx),scaled(axisDelta[1],ny)),particleDot=e.add(scaled(normal[0],relativeParticleX),scaled(normal[1],relativeParticleY)),denominator=scaled(shift,e.add(scaled(guide[0],nx),scaled(guide[1],ny)));
  const lift=e.divide(minus(c(dot(normal,edge)),e.add(axisDot,particleDot)),denominator),coordinatePath=compileBoardCoordinatePath(data.source.coordinateUnits,[cam,lift,roller]);
  // Tangential and thickness coordinates in the owner's REAL source frame.
  // The owner-normal equation above is identically zero algebraically.
  const relativeGuideX=e.add(scaled(guide[0],cos),scaled(guide[1],sin)),relativeGuideY=minus(scaled(guide[1],cos),scaled(guide[0],sin));
  const relativeX=minus(e.add(e.add(scaled(axisDelta[0],cos),scaled(axisDelta[1],sin)),e.add(relativeParticleX,scaled(shift,e.multiply(relativeGuideX,lift)))),c(edge[0]));
  const relativeY=minus(e.add(minus(scaled(axisDelta[1],cos),scaled(axisDelta[0],sin)),e.add(relativeParticleY,scaled(shift,e.multiply(relativeGuideY,lift)))),c(edge[1]));
  const edgeVector=sub(feature.edgeEnd,feature.edgeStart),length=Math.hypot(edgeVector[0],edgeVector[1]),along=e.add(scaled(edgeVector[0]/length,relativeX),scaled(edgeVector[1]/length,relativeY)),z=e.add(c(feature.incidentParticle[2]),scaled(shift*guide[2],lift));
  const projection=compileBoardCoordinatePath(['mm','mm'],[along,z]),limits=data.source.coordinates[1].limits!,pending=[{a:0,b:1,depth:0}];let finiteFeatureIntervals=0;
  while(pending.length){
    const segment=pending.pop()!,p=boundBoardCoordinatePath(projection,segment.a,segment.b).coordinateBounds,q=boundBoardCoordinatePath(coordinatePath,segment.a,segment.b).coordinateBounds;
    if(p[0][0]>=0&&p[0][1]<=length&&p[1][0]>=feature.faceMinimumZ&&p[1][1]<=feature.faceMaximumZ&&q[1][0]>=limits[0]&&q[1][1]<=limits[1]){finiteFeatureIntervals++;continue;}
    if(segment.depth>=10)throw new Error('The analytic contact leaves its finite cut face, thickness or real guide domain; a feature/stop event is required.');
    const middle=(segment.a+segment.b)/2;pending.push({a:middle,b:segment.b,depth:segment.depth+1},{a:segment.a,b:middle,depth:segment.depth+1});
  }
  const start=sampleBoardCoordinatePath(coordinatePath,0).coordinates,path:CamFiniteFaceCoordinatePath=freeze({kind:'actual-cam-finite-face-coordinate-path',sourceDigest:registry.sourceDigest,sourcePartIds:[...registry.sourcePartIds],coordinatePath,feature:structuredClone(feature),startFollowerCorrectionMm:start[1]-previous.state.followerDisplacementMm,finiteFeatureIntervals,physicalPassed:false});
  finitePaths.set(path,{registry,data});return path;
}
/** All source material still has to pass, including holes, other faces and
 * every board outside the chosen contact. The finite plane alone cannot
 * authorize an infinite edge extension or discard the rest of the product. */
export function certifyCamFiniteFaceMaterialPath(project:Project,registry:CamContinuationRegistry,path:CamFiniteFaceCoordinatePath){
  const data=lookup(project,registry),record=finitePaths.get(path);if(!record||record.registry!==registry||record.data!==data)throw new Error('Actual finite-face material proof requires its live same-source path.');
  let relative=data.relative.get(path.feature.ownerBodyId);if(!relative){relative=rebaseMovingBoardBoundaries(data.boundaries,path.feature.ownerBodyId,data.source.coordinateUnits);data.relative.set(path.feature.ownerBodyId,relative);}
  return{...certifyMovingBoardAnalyticPath(relative,path.coordinatePath),sourceDigest:registry.sourceDigest,finiteFeatureIntervals:path.finiteFeatureIntervals,physicalPassed:false as const};
}
