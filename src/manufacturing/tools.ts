import type {ToolDefinition,Project,ManufacturingSettings,Diagnostic} from '../core/types';
import {EditorError} from '../core/types';
import type {EditorEngine} from '../core/engine';
import {getManufacturing,validateManufacturing,packSheets,productionPreflight,calibrationSVG,sheetSVG,sheetDXF} from './model';
import {createConnectorCommands} from './connectors';
import {exportProduction} from './export-production';
import {writeOutput} from '../bridge/desktop';
import {safeName} from '../io/project';
const str={type:'string'},num={type:'number'},pos={type:'number',exclusiveMinimum:0},nonneg={type:'number',minimum:0},bool={type:'boolean'},projectId={type:'string'},expectedRevision={type:'integer',minimum:0};
const v2={type:'array',items:num,minItems:2,maxItems:2};
const file={outputPath:str,overwrite:bool};
const manufacturingProps={process:{type:'string',enum:['die-cut','laser']},sheetWidth:pos,sheetHeight:pos,margin:nonneg,spacing:nonneg,bleed:nonneg,kerf:nonneg,fitClearance:nonneg,minFeature:nonneg,minBridge:nonneg,printDpi:{type:'integer',minimum:72,maximum:600},duplexFlip:{type:'string',enum:['long-edge','short-edge']},registrationMarks:bool,allowRotation:bool,materialName:str,materialThickness:pos};
const obj=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const define=(name:string,description:string,properties:Record<string,unknown>={},required:string[]=[],readOnly=false):ToolDefinition=>({name,description,inputSchema:obj({projectId,expectedRevision,...properties},['projectId',...required]),annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:false}});
export const MANUFACTURING_TOOLS:ToolDefinition[]=[
 define('kap_manufacturing_get','读取模切/激光工艺、板材、刀缝、出血、印刷和双面配准设置。',{},[],true),
 define('kap_manufacturing_set','设置可生产玩具的制造参数。模切刀缝必须为0；激光补偿由工具自动计算。',{changes:obj(manufacturingProps)},['changes']),
 define('kap_layout_pack','按板材尺寸自动拼板，考虑印刷出血、边距和切割补偿。每件只出现一次。'),
 define('kap_layout_get','读取当前生产拼板坐标。',{},[],true),
 define('kap_layout_set','编辑实际生产拼板；保存前检查边界、重复和零件引用。',{placements:{type:'array',items:obj({partId:str,sheet:{type:'integer',minimum:0},x:num,y:num,rotation:{type:'integer',enum:[0,90]}},['partId','sheet','x','y','rotation'])},sheetCount:{type:'integer',minimum:1}},['placements','sheetCount']),
 define('kap_connector_create','在已正确定位的两片正交卡纸上原子生成插舌、承接槽和连接。A边缘需位于B朝向插舌的一侧板面。',{partA:str,partB:str,name:str,edgeCenter:v2,width:pos,depth:pos,angle:num,clearance:nonneg},['partA','partB','edgeCenter','width','depth','angle']),
 define('kap_production_preflight','检查几何、制造参数、板厚、细桥、刀缝补偿、拼板和步骤，返回定位诊断。',{},[],true),
 define('kap_export_production','导出完整生产ZIP：同版正反印刷PDF、各板SVG/DXF、BOM、工艺、工程、校准条、说明书。存在error时拒绝导出。',{...file,includeTutorial:bool}),
 define('kap_export_calibration','导出名义槽宽试插条SVG，以实测板材和机器校准配合。',file),
 define('kap_export_sheet','按板号导出生产切割SVG或DXF。单位mm，激光模式自动补偿刀缝。',{...file,sheet:{type:'integer',minimum:0},format:{type:'string',enum:['svg','dxf']}},['sheet']),
];
export async function manufacturingExecute(engine:EditorEngine,name:string,args:Record<string,any>,progress:(message:string)=>void){
 const p=engine.getProject(args.projectId);if(args.expectedRevision!==undefined&&args.expectedRevision!==p.revision)throw new EditorError('REVISION_CONFLICT','工程版本已经改变');
 const update=(changes:Record<string,unknown>)=>engine.execute('kap_project_update',{projectId:p.id,expectedRevision:p.revision,changes});
 if(name==='kap_manufacturing_get')return {projectId:p.id,revision:p.revision,manufacturing:getManufacturing(p)};
 if(name==='kap_manufacturing_set'){const manufacturing={...getManufacturing(p),...args.changes};validateManufacturing(manufacturing);return update({manufacturing});}
 if(name==='kap_layout_pack'){const layout=packSheets(p);layout.sourceRevision=p.revision+1;const result=await update({layout});return {...result,layout};}
 if(name==='kap_layout_get')return {projectId:p.id,revision:p.revision,layout:p.layout||null};
 if(name==='kap_layout_set'){const layout={placements:args.placements,sheetCount:args.sheetCount,sourceRevision:p.revision+1};const diagnostics=productionPreflight({...p,revision:p.revision+1},layout);if(diagnostics.some(d=>d.severity==='error'))throw new EditorError('INVALID_LAYOUT','拼板存在需要修复的问题',diagnostics);return update({layout});}
 if(name==='kap_connector_create'){const proposal=createConnectorCommands(p,{partA:args.partA,partB:args.partB,name:args.name,edgeCenter:args.edgeCenter,width:args.width,depth:args.depth,angle:args.angle,clearance:args.clearance??getManufacturing(p).fitClearance});const result=await engine.execute('kap_batch',{projectId:p.id,expectedRevision:p.revision,commands:proposal.commands});return {...result,summary:proposal.summary};}
 if(name==='kap_production_preflight'){const domain=await engine.execute('kap_project_validate',{projectId:p.id}),diagnostics=[...(domain.diagnostics||[]),...productionPreflight(p)];return {projectId:p.id,revision:p.revision,valid:!diagnostics.some(d=>d.severity==='error'),diagnostics};}
 if(name==='kap_export_calibration')return writeOutput(new Blob([calibrationSVG(p)],{type:'image/svg+xml'}),safeName(p.name)+'-calibration.svg',args);
 if(name==='kap_export_sheet'){if(!p.layout)throw new EditorError('MISSING_LAYOUT','请先生成拼板');if(args.sheet>=p.layout.sheetCount)throw new EditorError('INVALID_ARGUMENT','板号超出范围');const format=args.format||'svg',data=format==='dxf'?sheetDXF(p,p.layout,args.sheet):sheetSVG(p,p.layout,args.sheet);return writeOutput(new Blob([data],{type:format==='dxf'?'application/dxf':'image/svg+xml'}),`${safeName(p.name)}-sheet-${args.sheet+1}.${format}`,args);}
 if(name==='kap_export_production'){const output=await exportProduction(p,{includeTutorial:args.includeTutorial!==false},progress);const saved=await writeOutput(output.blob,safeName(p.name)+'-production.zip',args);return {...saved,projectId:p.id,revision:p.revision,manifest:output.manifest,diagnostics:output.diagnostics};}
 throw new EditorError('UNKNOWN_TOOL',name);
}
