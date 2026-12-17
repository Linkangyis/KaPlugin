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
import {getPartManufacturing,getStockManufacturing} from './stocks';
import {sheetAI} from './illustrator';
import {sheetCDR,CDR_FORMAT} from './coreldraw';
import {MANUFACTURING_JOB_TOOLS,MANUFACTURING_JOB_START_SCHEMAS,type ManufacturingStartTool} from '../io/manufacturing-jobs';
const str={type:'string'},num={type:'number'},pos={type:'number',exclusiveMinimum:0},nonneg={type:'number',minimum:0},bool={type:'boolean'},projectId={type:'string'},expectedRevision={type:'integer',minimum:0};
const v2={type:'array',items:num,minItems:2,maxItems:2};
const file={outputPath:str,overwrite:bool};
const stockId={anyOf:[str,{type:'null'}]};
const manufacturingProps={process:{type:'string',enum:['die-cut','laser']},sheetWidth:pos,sheetHeight:pos,margin:nonneg,spacing:nonneg,bleed:nonneg,kerf:nonneg,fitClearance:nonneg,minFeature:nonneg,minBridge:nonneg,printDpi:{type:'integer',minimum:72,maximum:600},duplexFlip:{type:'string',enum:['long-edge','short-edge']},registrationMarks:bool,allowRotation:bool,materialName:str,materialThickness:pos,partLabels:bool,labelFontSizeMm:{type:'number',minimum:1.5,maximum:8}};
const obj=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const define=(name:string,description:string,properties:Record<string,unknown>={},required:string[]=[],readOnly=false):ToolDefinition=>({name,description,inputSchema:obj({projectId,expectedRevision,...properties},['projectId',...required]),annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:false}});
export const MANUFACTURING_TOOLS:ToolDefinition[]=[
 define('kap_manufacturing_get','读取默认或指定stockId板材的工艺、板幅、刀缝、出血、双面配准及旁注编号设置。',{stockId},[],true),
 define('kap_manufacturing_set','设置制造参数。省略stockId保留旧默认设置方式；显式stockId（null为默认板）按板材更新，可用syncThickness控制绑定零件厚度同步（默认true）。不同板材参数相互独立。编号在留白处，模切刀缝必须0。',{stockId,syncThickness:bool,changes:obj(manufacturingProps)},['changes']),
 define('kap_layout_pack','按板材stockId分别自动拼板，不同板材（即使同厚度）绝不混板。每页使用该板材的板幅、出血、边距、补偿和编号空间；返回sheetStockIds映射，每件只出现一次。'),
 define('kap_layout_get','读取当前生产拼板坐标。',{},[],true),
 define('kap_layout_set','编辑生产拼板；多板材必须提供与sheetCount等长的sheetStockIds（null代表默认板）。逐页检查板材匹配、边界、重复和实际补偿间距。',{placements:{type:'array',items:obj({partId:str,sheet:{type:'integer',minimum:0},x:num,y:num,rotation:{type:'integer',enum:[0,90]}},['partId','sheet','x','y','rotation'])},sheetCount:{type:'integer',minimum:1},sheetStockIds:{type:'array',items:stockId}},['placements','sheetCount']),
 define('kap_connector_create','在已正确定位的两片正交卡纸上原子生成插舌、承接槽和连接。A边缘需位于B朝向插舌的一侧板面。',{partA:str,partB:str,name:str,edgeCenter:v2,width:pos,depth:pos,angle:num,clearance:nonneg},['partA','partB','edgeCenter','width','depth','angle']),
 define('kap_production_preflight','完整生产门禁：实体穿模（含胶接组）、真实孔槽和全件连接、逐片装入路径、编号/步骤/印刷/刀线/拼板；静态产品检查重力稳定性，机构产品检查完整材料周期及工程配置的正反自由机架受载：physics.mechanismLoadMode=duration（默认）时每向physics.mechanismDurationSec秒（默认1秒，无上限），full-cycle则核验完整输入周期。短时通过只代表所列受载时段。机构全部真实板件必须纳入同一受载模型；尚无完整后端、取消或覆盖不足会明确阻止生产。',{},[],true),
 define('kap_assembly_check','独立检查所有片件真实穿模、连接与孔槽、连通性和连续直线装配路径，无需先拼板；返回零件对、步骤及修复定位信息。',{},[],true),
 define('kap_physics_settings_get','读取重力模拟时长、位移/掉落/转动阈值、地面和摩擦参数。',{},[],true),
 define('kap_physics_settings_set','设置工程物理检查参数，单位mm、秒与度；生产前检查始终包含物理模拟。',{changes:obj(physicsProperties)},['changes']),
 define('kap_physics_check','在隔离的真实刚体世界检查所有纸片（含隐藏/锁定项）掉落和全程最大位移；不改变工程姿态。真实孔槽靠接触摩擦，只有有效胶接记录按已涂胶并固化计算；glueAssumptions列明依赖胶水的片件，实物未涂胶时须纠正连接记录。contactQuality复核末态穿模和地面支承；PHYSICS_CONTACT_QUALITY_ERROR表示数值结果不可靠，位移仅供诊断，不能解释为实物松脱或放行生产。numerics返回实际积分步长。',{settings:obj(physicsProperties)},[],true),
 define('kap_export_production','导出完整生产ZIP。多板材按stock标识分文件夹，每组独立正反PDF、BOM、工艺和校准条；各sheets/NNN内有CUT.svg/CUT.dxf/CUT.ai（AI5兼容矢量）/CUT.cdr（CorelDRAW兼容CDRX，32位CMX/CCX交换格式，非现代原生CDR）和全尺寸print-front.tif/print-back.tif（RGB无损，与PDF同像素/DPI/背翻/出血）。CDR仅含实际CUT刀线，无文字或套准标记，保留真实板幅和刀缝补偿；完全离线，无需外部转换软件。顶层提供板材索引、完整工程与说明书；存在error拒绝导出。',{...file,includeTutorial:bool}),
 define('kap_export_calibration','导出指定stockId（省略/null为默认板）的名义槽宽试插条SVG，以实测板材和机器校准配合。',{...file,stockId}),
 define('kap_export_sheet','按全局板号（从0开始）导出生产切割SVG、DXF、AI或CDR。真实毫米板幅，激光模式自动补偿刀缝；AI/CDR只含CUT刀线，无旁注编号和套准标记。CDR通过内置TS转换器输出RIFF/CDRX（32位CMX/CCX交换格式），供CorelDRAW兼容打开，不是现代原生CDR；format:cdr，outputPath以.cdr结尾。无需外部软件。',{...file,sheet:{type:'integer',minimum:0},format:{type:'string',enum:['svg','dxf','ai','cdr']}},['sheet']),
];
for(const tool of MANUFACTURING_TOOLS){const jobSchema=MANUFACTURING_JOB_START_SCHEMAS[tool.name as ManufacturingStartTool];if(jobSchema)tool.inputSchema=jobSchema;}
MANUFACTURING_TOOLS.push(...MANUFACTURING_JOB_TOOLS);
export async function manufacturingExecute(engine:EditorEngine,name:string,args:Record<string,any>,progress:(message:string,ratio?:number)=>void){
 const p=engine.getProject(args.projectId);if(args.expectedRevision!==undefined&&args.expectedRevision!==p.revision)throw new EditorError('REVISION_CONFLICT','工程版本已经改变');
 const update=(changes:Record<string,unknown>)=>engine.execute('kap_project_update',{projectId:p.id,expectedRevision:p.revision,changes});
 if(name==='kap_manufacturing_get')return {projectId:p.id,revision:p.revision,stockId:args.stockId??null,manufacturing:getStockManufacturing(p,args.stockId)};
 if(name==='kap_physics_settings_get')return {projectId:p.id,revision:p.revision,physics:getPhysicsSettings(p)};
 if(name==='kap_physics_settings_set'){const physics={...getPhysicsSettings(p),...args.changes};validatePhysicsSettings(physics);return update({physics});}
 if(name==='kap_physics_check'){const physics=await checkPhysics(p,{settings:args.settings,onProgress:item=>progress(item.message)});return {projectId:p.id,revision:p.revision,valid:physics.passed,physics,diagnostics:physics.diagnostics};}
 if(name==='kap_assembly_check'){const assembly=await checkAssembly(p,progress);return {projectId:p.id,revision:p.revision,valid:assembly.passed,assembly,diagnostics:assembly.diagnostics};}
 if(name==='kap_manufacturing_set'){if(Object.prototype.hasOwnProperty.call(args,'stockId'))return engine.execute('kap_stock_update',{projectId:p.id,expectedRevision:p.revision,stockId:args.stockId,changes:{manufacturing:args.changes,...(args.changes.materialName?{name:args.changes.materialName}:{})},syncThickness:args.syncThickness??true});const manufacturing={...getManufacturing(p),...args.changes};validateManufacturing(manufacturing);return update({manufacturing});}
 if(name==='kap_layout_pack'){const layout=packSheets(p);layout.sourceRevision=p.revision+1;const result=await update({layout});return {...result,layout};}
 if(name==='kap_layout_get')return {projectId:p.id,revision:p.revision,layout:p.layout||null};
 if(name==='kap_layout_set'){const layout={placements:args.placements,sheetCount:args.sheetCount,...(args.sheetStockIds?{sheetStockIds:args.sheetStockIds}:{}),sourceRevision:p.revision+1};const diagnostics=productionPreflight({...p,revision:p.revision+1},layout,false);if(diagnostics.some(d=>d.severity==='error'))throw new EditorError('INVALID_LAYOUT','拼板存在需要修复的问题',diagnostics);return update({layout});}
 if(name==='kap_connector_create'){const receiver=p.parts.find(part=>part.id===args.partB);const proposal=createConnectorCommands(p,{partA:args.partA,partB:args.partB,name:args.name,edgeCenter:args.edgeCenter,width:args.width,depth:args.depth,angle:args.angle,clearance:args.clearance??(receiver?getPartManufacturing(p,receiver):getManufacturing(p)).fitClearance});const result=await engine.execute('kap_batch',{projectId:p.id,expectedRevision:p.revision,commands:proposal.commands});return {...result,summary:proposal.summary};}
 if(name==='kap_production_preflight')return inspectProduction(p,progress);
 if(name==='kap_export_calibration')return writeOutput(new Blob([calibrationSVG(p,args.stockId)],{type:'image/svg+xml'}),safeName(p.name)+(args.stockId?'-'+safeName(args.stockId):'')+'-calibration.svg',args);
 if(name==='kap_export_sheet'){if(!p.layout)throw new EditorError('MISSING_LAYOUT','请先生成拼板');if(args.sheet>=p.layout.sheetCount)throw new EditorError('INVALID_ARGUMENT','板号超出范围');const preflight=await inspectProduction(p,progress);if(!preflight.valid)throw new EditorError('PRODUCTION_PREFLIGHT_FAILED','生产板材未通过完整预检',{preflight});const format=args.format||'svg';if(format==='cdr')progress(`正在转换第 ${args.sheet+1} 板 CorelDRAW 兼容 CDR…`);const data=format==='cdr'?await sheetCDR(p,p.layout,args.sheet):format==='dxf'?sheetDXF(p,p.layout,args.sheet):format==='ai'?sheetAI(p,p.layout,args.sheet):sheetSVG(p,p.layout,args.sheet);const saved=await writeOutput(new Blob([data],{type:format==='cdr'?'application/vnd.corel-draw':format==='dxf'?'application/dxf':format==='ai'?'application/postscript':'image/svg+xml'}),`${safeName(p.name)}-sheet-${args.sheet+1}.${format}`,args);return {...saved,...(format==='cdr'?{formatInfo:CDR_FORMAT}:{})};}
 if(name==='kap_export_production'){const output=await exportProduction(p,{includeTutorial:args.includeTutorial!==false},progress);progress(nativeHost()?'正在写入生产资源包，请稍候…':'正在交给浏览器下载生产资源包…');const saved=await writeOutput(output.blob,safeName(p.name)+'-production.zip',args);return {...saved,projectId:p.id,revision:p.revision,manifest:output.manifest,diagnostics:output.diagnostics};}
 throw new EditorError('UNKNOWN_TOOL',name);
}
