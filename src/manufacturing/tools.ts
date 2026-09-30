import type {ToolDefinition,Project,ManufacturingSettings,Diagnostic} from '../core/types';
import {EditorError} from '../core/types';
import type {EditorEngine} from '../core/engine';
import {getManufacturing,validateManufacturing,packSheets,productionPreflight,calibrationSVG,sheetSVG,sheetDXF} from './model';
import {createConnectorCommands} from './connectors';
import {exportProduction} from './export-production';
import {writeOutput,nativeHost} from '../bridge/desktop';
import {safeName} from '../io/project';
import {physicsProperties} from '../physics/schema';
import {getPhysicsSettings,validatePhysicsSettings} from '../physics/types';
import {checkPhysics} from '../physics/check';
import {checkAssembly} from './assembly-check';
import {inspectProduction} from './preflight';
const str={type:'string'},num={type:'number'},pos={type:'number',exclusiveMinimum:0},nonneg={type:'number',minimum:0},bool={type:'boolean'},projectId={type:'string'},expectedRevision={type:'integer',minimum:0};
const v2={type:'array',items:num,minItems:2,maxItems:2};
const file={outputPath:str,overwrite:bool};
const manufacturingProps={process:{type:'string',enum:['die-cut','laser']},sheetWidth:pos,sheetHeight:pos,margin:nonneg,spacing:nonneg,bleed:nonneg,kerf:nonneg,fitClearance:nonneg,minFeature:nonneg,minBridge:nonneg,printDpi:{type:'integer',minimum:72,maximum:600},duplexFlip:{type:'string',enum:['long-edge','short-edge']},registrationMarks:bool,allowRotation:bool,materialName:str,materialThickness:pos,partLabels:bool,labelFontSizeMm:{type:'number',minimum:1.5,maximum:8}};
const obj=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const define=(name:string,description:string,properties:Record<string,unknown>={},required:string[]=[],readOnly=false):ToolDefinition=>({name,description,inputSchema:obj({projectId,expectedRevision,...properties},['projectId',...required]),annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:false}});
export const MANUFACTURING_TOOLS:ToolDefinition[]=[
 define('kap_manufacturing_get','读取模切/激光工艺、板材、刀缝、出血、双面配准及留白旁注编号设置。',{},[],true),
 define('kap_manufacturing_set','设置可生产玩具的制造参数。partLabels 控制正反印刷留白处的零件编号，labelFontSizeMm 为字号毫米数（1.5–8）；编号不覆盖零件图案。模切刀缝必须为0；激光补偿由工具自动计算。',{changes:obj(manufacturingProps)},['changes']),
 define('kap_layout_pack','按板材尺寸自动拼板，考虑印刷出血、边距、切割补偿并为旁注编号预留空间。每件只出现一次。'),
 define('kap_layout_get','读取当前生产拼板坐标。',{},[],true),
 define('kap_layout_set','编辑实际生产拼板；保存前检查边界、重复和零件引用。',{placements:{type:'array',items:obj({partId:str,sheet:{type:'integer',minimum:0},x:num,y:num,rotation:{type:'integer',enum:[0,90]}},['partId','sheet','x','y','rotation'])},sheetCount:{type:'integer',minimum:1}},['placements','sheetCount']),
 define('kap_connector_create','在已正确定位的两片正交卡纸上原子生成插舌、承接槽和连接。A边缘需位于B朝向插舌的一侧板面。',{partA:str,partB:str,name:str,edgeCenter:v2,width:pos,depth:pos,angle:num,clearance:nonneg},['partA','partB','edgeCenter','width','depth','angle']),
 define('kap_production_preflight','完整生产门禁：实体穿模（含胶接组）、真实孔槽和全件连接、逐片装入路径、编号/步骤/印刷/刀线/拼板及重力稳定性；结构失败时不会用物理通过代替。',{},[],true),
 define('kap_assembly_check','独立检查所有片件真实穿模、连接与孔槽、连通性和连续直线装配路径，无需先拼板；返回零件对、步骤及修复定位信息。',{},[],true),
 define('kap_physics_settings_get','读取重力模拟时长、位移/掉落/转动阈值、地面和摩擦参数。',{},[],true),
 define('kap_physics_settings_set','设置工程物理检查参数，单位mm、秒与度；生产前检查始终包含物理模拟。',{changes:obj(physicsProperties)},['changes']),
 define('kap_physics_check','在隔离的真实刚体世界检查所有纸片（含隐藏/锁定项）掉落和全程最大位移；不改变工程姿态。',{settings:obj(physicsProperties)},[],true),
 define('kap_export_production','导出完整生产ZIP：同版正反印刷PDF、各板SVG/DXF、BOM、工艺、工程、校准条、说明书。存在error时拒绝导出。',{...file,includeTutorial:bool}),
 define('kap_export_calibration','导出名义槽宽试插条SVG，以实测板材和机器校准配合。',file),
 define('kap_export_sheet','按板号导出生产切割SVG或DXF。单位mm，激光模式自动补偿刀缝。',{...file,sheet:{type:'integer',minimum:0},format:{type:'string',enum:['svg','dxf']}},['sheet']),
];
export async function manufacturingExecute(engine:EditorEngine,name:string,args:Record<string,any>,progress:(message:string,ratio?:number)=>void){
 const p=engine.getProject(args.projectId);if(args.expectedRevision!==undefined&&args.expectedRevision!==p.revision)throw new EditorError('REVISION_CONFLICT','工程版本已经改变');
 const update=(changes:Record<string,unknown>)=>engine.execute('kap_project_update',{projectId:p.id,expectedRevision:p.revision,changes});
 if(name==='kap_manufacturing_get')return {projectId:p.id,revision:p.revision,manufacturing:getManufacturing(p)};
 if(name==='kap_physics_settings_get')return {projectId:p.id,revision:p.revision,physics:getPhysicsSettings(p)};
 if(name==='kap_physics_settings_set'){const physics={...getPhysicsSettings(p),...args.changes};validatePhysicsSettings(physics);return update({physics});}
 if(name==='kap_physics_check'){const physics=await checkPhysics(p,{settings:args.settings,onProgress:item=>progress(item.message)});return {projectId:p.id,revision:p.revision,valid:physics.passed,physics,diagnostics:physics.diagnostics};}
 if(name==='kap_assembly_check'){const assembly=await checkAssembly(p,progress);return {projectId:p.id,revision:p.revision,valid:assembly.passed,assembly,diagnostics:assembly.diagnostics};}
 if(name==='kap_manufacturing_set'){const manufacturing={...getManufacturing(p),...args.changes};validateManufacturing(manufacturing);return update({manufacturing});}
 if(name==='kap_layout_pack'){const layout=packSheets(p);layout.sourceRevision=p.revision+1;const result=await update({layout});return {...result,layout};}
 if(name==='kap_layout_get')return {projectId:p.id,revision:p.revision,layout:p.layout||null};
 if(name==='kap_layout_set'){const layout={placements:args.placements,sheetCount:args.sheetCount,sourceRevision:p.revision+1};const diagnostics=productionPreflight({...p,revision:p.revision+1},layout,false);if(diagnostics.some(d=>d.severity==='error'))throw new EditorError('INVALID_LAYOUT','拼板存在需要修复的问题',diagnostics);return update({layout});}
 if(name==='kap_connector_create'){const proposal=createConnectorCommands(p,{partA:args.partA,partB:args.partB,name:args.name,edgeCenter:args.edgeCenter,width:args.width,depth:args.depth,angle:args.angle,clearance:args.clearance??getManufacturing(p).fitClearance});const result=await engine.execute('kap_batch',{projectId:p.id,expectedRevision:p.revision,commands:proposal.commands});return {...result,summary:proposal.summary};}
 if(name==='kap_production_preflight')return inspectProduction(p,progress);
 if(name==='kap_export_calibration')return writeOutput(new Blob([calibrationSVG(p)],{type:'image/svg+xml'}),safeName(p.name)+'-calibration.svg',args);
 if(name==='kap_export_sheet'){if(!p.layout)throw new EditorError('MISSING_LAYOUT','请先生成拼板');if(args.sheet>=p.layout.sheetCount)throw new EditorError('INVALID_ARGUMENT','板号超出范围');const preflight=await inspectProduction(p,progress);if(!preflight.valid)throw new EditorError('PRODUCTION_PREFLIGHT_FAILED','生产板材未通过完整预检',{preflight});const format=args.format||'svg',data=format==='dxf'?sheetDXF(p,p.layout,args.sheet):sheetSVG(p,p.layout,args.sheet);return writeOutput(new Blob([data],{type:format==='dxf'?'application/dxf':'image/svg+xml'}),`${safeName(p.name)}-sheet-${args.sheet+1}.${format}`,args);}
 if(name==='kap_export_production'){const output=await exportProduction(p,{includeTutorial:args.includeTutorial!==false},progress);progress(nativeHost()?'正在写入生产资源包，请稍候…':'正在交给浏览器下载生产资源包…');const saved=await writeOutput(output.blob,safeName(p.name)+'-production.zip',args);return {...saved,projectId:p.id,revision:p.revision,manifest:output.manifest,diagnostics:output.diagnostics};}
 throw new EditorError('UNKNOWN_TOOL',name);
}
