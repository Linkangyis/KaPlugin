import type {Project} from '../core/types';
import {getPhysicsSettings} from '../physics/types';
import {getPartStockId,getStockManufacturing} from '../manufacturing/stocks';
import {geometryDigest} from '../mechanics/generation-stamp';
import {prepareIsolatedUnifiedMechanismRuntime} from '../mechanics/unified-runtime';
import type {MechanismProductionReport} from '../mechanics/production-check';
import {groundPhysicsSourceDigest} from '../mechanics/ground-physics-coverage';
import {boardMechanismDocumentationHTML,type BoardMechanismDocumentation} from './g2-design-documents';

const format=(value:number)=>Number(value.toFixed(6));
const csv=(rows:unknown[][])=>'\ufeff'+rows.map(row=>row.map(value=>'"'+String(value??'').replaceAll('"','""')+'"').join(',')).join('\r\n');

/** One source for manufacturing, operations and the physical-calibration blank.
 * Reference rpm/ratios are labelled ideal values; measured columns stay blank. */
export async function mechanismProductionDocuments(project:Project,production:MechanismProductionReport){
  if(production.projectId!==project.id||production.revision!==project.revision||production.status!=='passed'||production.sourceDigest!==await groundPhysicsSourceDigest(project))throw new Error('机构资料只能随同一源版本的完整生产检查生成');
  const parts=new Map(project.parts.map(part=>[part.id,part])),physics=getPhysicsSettings(project),data=project.mechanics!;
  const operations:Record<string,unknown>[]=[],conditions:string[]=[];
  for(const mechanism of data.mechanisms){
    const runtime=await prepareIsolatedUnifiedMechanismRuntime(project,mechanism.id);
    try{
      const sample=runtime.sample(0),drive=data.drives.find(d=>mechanism.driveIds.includes(d.id)),inputRpm=drive?drive.angularVelocityRadPerSec*60/(2*Math.PI):0;
      const shafts=sample.shafts.map(shaft=>({shaftId:shaft.id,name:data.shafts.find(s=>s.id===shaft.id)?.name??shaft.id,referenceRpm:shaft.rpm,ratioToInput:inputRpm?shaft.rpm/inputRpm:null,angleRad:shaft.angleRad}));
      operations.push({mechanismId:mechanism.id,name:mechanism.name,driveId:drive?.id,inputRpm,declaredInputTorqueLimitNmm:drive?.torqueLimitNmm,shafts,fullPoseRepeatInputTurns:sample.fullPoseRepeatInputTurns,driveCycleInputTurns:sample.driveCycleInputTurns??null,inputWorkingRangeRad:sample.inputWorkingRangeRad??null,sliderCranks:sample.sliderCranks,rack:sample.rack,camFollower:sample.camFollower,boundaryInputs:sample.boundaryInputs??[]});
      conditions.push(`${mechanism.name}：输入参考 ${format(inputRpm)} rpm，声明输入力矩上限 ${drive?.torqueLimitNmm??'未设置'} N·mm；它们是软件条件，实测栏未填写。`);
      conditions.push(...shafts.map(shaft=>`${shaft.name}：理想参考 ${format(shaft.referenceRpm)} rpm，${shaft.ratioToInput===null?'输入比值未定义':`相对输入 ${format(shaft.ratioToInput)}（正负表示方向）`}。`));
      if(sample.inputWorkingRangeRad)conditions.push(`${mechanism.name} 的输入工作范围为 [${sample.inputWorkingRangeRad.map(format).join(', ')}] rad，实际限位不得越过。`);
      else if(sample.fullPoseRepeatInputTurns)conditions.push(`${mechanism.name} 完整材料姿态重复需要 ${sample.fullPoseRepeatInputTurns} 个输入圈；按整个范围进行正反试摇。`);
      else if(sample.driveCycleInputTurns)conditions.push(`${mechanism.name} 的驱动周期为 ${sample.driveCycleInputTurns} 个输入圈；自由滚轮累计姿态不保证同时复位。`);
    }finally{runtime.dispose();}
  }
  conditions.push(`软件采用均匀密度 ${physics.densityKgM3} kg/m³、地面高度 ${physics.groundYmm} mm、地面摩擦系数 ${physics.friction}；孔轴和导轨按理想居中刚性处理。`,'先完成全部标示胶面固化，确认运动孔、导轨与齿面无胶，再从小角度手动检查整个正反工作范围；发生卡住、掉落或异常阻力应停止并修正实际构造。');
  const stockIds=[...new Set(project.parts.map(getPartStockId))],calibration=[...stockIds.map(id=>{const stock=getStockManufacturing(project,id);return `${id??'默认板材'}：名义板厚 ${stock.materialThickness} mm，${stock.process==='laser'?`激光刀缝 ${stock.kerf} mm（已补偿一次）`:'模切名义轮廓'}。先试切并测量板厚、轴孔、齿侧隙和叠片累计厚度。`;}),
    '胶面红点是声明锚点，不是涂胶面积；只在两片实际接触区域胶合。使用所选胶水的厂商固化时间，逐处记录胶水批次、开始与完成时间；未固化前不加载。',
    '叠片轴可使用本工程已有的对应孔座作为临时同轴检查基准，逐层检查端面对齐；孔座运动面保持无胶。没有真实定位构造的轴不能靠画面看似同轴判断装好。',
    '记录孔座两端同轴度、轴偏摆、实际径向游隙、挡圈轴向间隙、齿层净距；确认挡圈限制窜动而不夹紧转动件。',
    '实物正反手摇、摩擦、所需输入力矩、木料及胶水强度与耐久必须另行记录，软件通过不代替这些实测。'];
  const document:BoardMechanismDocumentation={projectId:project.id,sourceRevision:project.revision,partCount:project.parts.length,softwareScope:production.scope,operatingConditions:conditions,calibration,
    glueFaces:project.joints.filter(j=>j.type==='glue').map(j=>({jointId:j.id,partA:j.partA,codeA:parts.get(j.partA)!.code,faceA:[...j.anchorA],partB:j.partB,codeB:parts.get(j.partB)!.code,faceB:[...j.anchorB]}))};
  const inventory=await Promise.all(project.parts.map(async part=>({partId:part.id,code:part.code,stockId:getPartStockId(part),thicknessMm:part.thickness,geometryDigest:await geometryDigest(part)})));
  const recordRows:unknown[][]=[['项目','板材 / 机构 / 连接 ID','名义或软件参考','实测值','日期 / 操作者','判定 / 备注']];
  for(const id of stockIds){const stock=getStockManufacturing(project,id);for(const [item,value] of [['板厚',stock.materialThickness],['刀缝',stock.process==='laser'?stock.kerf:0],['轴孔游隙','按实际配合'],['叠片累计厚度误差','按实际层数']] as const)recordRows.push([item,id??'默认板材',value,'','','尚未实测']);}
  for(const glue of document.glueFaces)recordRows.push(['胶接批次 / 固化',glue.jointId,`${glue.codeA} ↔ ${glue.codeB}`,'','','填写胶水型号、批次、开始 / 完成时间']);
  for(const mechanism of data.mechanisms)for(const item of ['正向完整工作域','反向完整工作域','回程与反向空行程','输入力矩','机架抗倾覆','轴偏摆 / 同轴度','运转耐久'])recordRows.push([item,mechanism.id,'软件参考见 operating.json','','','尚未实测']);
  if(production.sourceDigest!==await groundPhysicsSourceDigest(project))throw new Error('生成运转资料期间源工程发生改变');
  return{html:boardMechanismDocumentationHTML(project,document),data:{format:'kaplugin-board-mechanism-operations',version:1,projectId:project.id,sourceRevision:project.revision,sourceDigest:production.sourceDigest,physicalPrototypeEvidence:'not-tested',softwareScope:production.scope,operations,inventory,generatedModules:data.generatedModules,glueFaces:document.glueFaces,assembly:project.steps},calibrationCSV:csv(recordRows)};
}
