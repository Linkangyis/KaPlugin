import Ajv from 'ajv';
import {physicsSettingsSchema} from '../physics/schema';
import { EditorError,type ToolDefinition } from './types';

type Schema=Record<string,any>;
export const str:Schema={type:'string'};
const name:Schema={type:'string',minLength:1,maxLength:256};
export const idSchema:Schema={type:'string',minLength:1,maxLength:256};
const num:Schema={type:'number'},positive:Schema={type:'number',exclusiveMinimum:0},nonnegative:Schema={type:'number',minimum:0},bool:Schema={type:'boolean'},color:Schema={type:'string',pattern:'^#[0-9a-fA-F]{6}$'};
const nullable=(schema:Schema):Schema=>({anyOf:[schema,{type:'null'}]});
export const tuple=(n:number):Schema=>({type:'array',items:num,minItems:n,maxItems:n});
export const vec2=tuple(2),vec3=tuple(3);
const arr=(items:Schema,minItems=0):Schema=>({type:'array',items,minItems});
const ids:Schema={...arr(idSchema),uniqueItems:true};
export const objectSchema=(properties:Record<string,Schema>,required=Object.keys(properties)):Schema=>({type:'object',additionalProperties:false,properties,required});
const choices=(...values:string[]):Schema=>({enum:values});
export const ringSchema:Schema={...arr(vec2,3),maxItems:10000};
const rings:Schema={...arr(ringSchema),maxItems:1000};
const printFeature=objectSchema({type:choices('beam','line'),from:vec2,to:vec2,width:positive,color},['type','from','to','width']);
export const partProperties={name,code:str,outline:ringSchema,holes:rings,thickness:positive,position:vec3,rotation:vec3,moduleId:nullable(idSchema),materialId:idSchema,visible:bool,locked:bool,notes:str,flipPrint:bool,printFeatures:arr(printFeature)};
const filterMultiplier:Schema={type:'number',minimum:0,maximum:3};
export const textureFiltersSchema=objectSchema({brightness:filterMultiplier,contrast:filterMultiplier,saturation:filterMultiplier},[]);
export const materialProperties={name,type:choices('paper','wood','brick','plaster','stone','roof','tile','image'),color,backColor:color,edgeColor:color,roughness:{type:'number',minimum:0,maximum:1},textureAssetId:nullable(idSchema),backTextureAssetId:nullable(idSchema),textureScale:vec2,textureRotation:num,textureOffset:vec2,backTextureScale:vec2,backTextureOffset:vec2,backTextureRotation:num,textureFilters:textureFiltersSchema,backTextureFilters:textureFiltersSchema};
const optionalMaterialFields=new Set(['textureOffset','backTextureScale','backTextureOffset','backTextureRotation','textureFilters','backTextureFilters']);
const moduleProperties={name,color,partIds:ids,notes:str};
const jointProperties={name,type:choices('tab-slot','cross-lap','glue'),partA:idSchema,partB:idSchema,anchorA:vec3,anchorB:vec3,clearance:nonnegative,notes:str,tab:objectSchema({width:positive,depth:positive,direction:vec2})};
const stepProperties={name,partIds:ids,direction:vec3,distance:nonnegative,duration:positive,notes:str,cameraId:nullable(idSchema)};
const cameraProperties={name,position:vec3,target:vec3,projection:choices('perspective','orthographic'),zoom:positive};
export const settingsProperties={units:{const:'mm'},defaultThickness:positive,clearance:nonnegative,gridSize:positive,snap:bool,background:color};
const assetProperties={name,mime:choices('image/png','image/jpeg','image/webp'),dataUrl:{type:'string',maxLength:30_000_000,pattern:'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$'}};
const partRequired=Object.keys(partProperties).filter(k=>!['flipPrint','printFeatures'].includes(k));
const manufacturingProperties={process:choices('die-cut','laser'),sheetWidth:{...positive,maximum:3000},sheetHeight:{...positive,maximum:3000},margin:nonnegative,spacing:nonnegative,bleed:nonnegative,kerf:nonnegative,fitClearance:nonnegative,minFeature:nonnegative,minBridge:nonnegative,printDpi:{type:'integer',minimum:72,maximum:600},duplexFlip:choices('long-edge','short-edge'),registrationMarks:bool,allowRotation:bool,materialName:name,materialThickness:positive,partLabels:bool,labelFontSizeMm:{type:'number',minimum:1.5,maximum:8}};
export const manufacturingSchema:Schema=objectSchema(manufacturingProperties,Object.keys(manufacturingProperties).filter(key=>!['partLabels','labelFontSizeMm'].includes(key)));
export const layoutSchema:Schema=objectSchema({placements:arr(objectSchema({partId:idSchema,sheet:{type:'integer',minimum:0},x:num,y:num,rotation:{enum:[0,90]}})),sheetCount:{type:'integer',minimum:0},sourceRevision:{type:'integer',minimum:0}});
export const projectSchema:Schema=objectSchema({schemaVersion:{const:1},id:idSchema,name,revision:{type:'integer',minimum:0},createdAt:str,updatedAt:str,settings:objectSchema(settingsProperties),parts:arr(objectSchema({id:idSchema,...partProperties},['id',...partRequired])),modules:arr(objectSchema({id:idSchema,...moduleProperties})),joints:arr(objectSchema({id:idSchema,...jointProperties},['id',...Object.keys(jointProperties).filter(k=>k!=='tab')])),materials:arr(objectSchema({id:idSchema,...materialProperties},['id',...Object.keys(materialProperties).filter(k=>!optionalMaterialFields.has(k))])),assets:arr(objectSchema({id:idSchema,...assetProperties})),steps:arr(objectSchema({id:idSchema,...stepProperties})),cameras:arr(objectSchema({id:idSchema,...cameraProperties})),manufacturing:manufacturingSchema,layout:layoutSchema,physics:physicsSettingsSchema},['schemaVersion','id','name','revision','createdAt','updatedAt','settings','parts','modules','joints','materials','assets','steps','cameras']);
export const viewProperties={mode:choices('3d','2d','split'),tool:choices('select','translate','rotate','scale'),space:choices('world','local'),materialMode:choices('printed','paper','modules'),explosion:{type:'number',minimum:0,maximum:1},labels:bool,grid:bool,cameraId:nullable(idSchema),autoSelect:bool,showTransform:bool};
export const playbackProperties={playing:bool,time:nonnegative,stepId:nullable(idSchema)};
export const workspaceSchema=objectSchema({projects:arr(projectSchema),activeProjectId:nullable(idSchema),selection:ids,view:objectSchema(viewProperties,Object.keys(viewProperties).filter(k=>k!=='autoSelect'&&k!=='showTransform')),playback:objectSchema(playbackProperties)});

export const DOMAIN_TOOLS:ToolDefinition[]=[];
function tool(suffix:string,description:string,properties:Record<string,Schema>={},required:string[]=[],readOnly=false,project=true){
  const common=project?{projectId:idSchema,...(!readOnly?{expectedRevision:{type:'integer',minimum:0}}:{})}:{};
  DOMAIN_TOOLS.push({name:`kap_${suffix}`,description,inputSchema:objectSchema({...common,...properties},[...(project?['projectId']:[]),...required]),annotations:{readOnlyHint:readOnly,destructiveHint:!readOnly&&/(delete|close|import_data)/.test(suffix),idempotentHint:readOnly,openWorldHint:false}});
}
tool('get_state','读取工程、选择、视图与播放状态。',{},[],true,false);
tool('get_capabilities','读取由当前命令实现生成的领域工具目录。',{},[],true,false);
tool('project_create','新建空白毫米工程并激活。',{name},[],false,false);
tool('project_list','列出已打开工程。',{},[],true,false);
tool('project_get','读取指定工程的完整数据。',{},[],true);
tool('project_update','更新工程名称、制造/物理参数或排版数据。',{changes:objectSchema({name,manufacturing:manufacturingSchema,layout:layoutSchema,physics:physicsSettingsSchema},[])},['changes']);
tool('project_activate','激活指定工程。');
tool('project_close','关闭指定工程；未保存状态由调用方提示。');
tool('project_import_data','载入现有完整工程数据，保留工程与实体ID；同ID工程需要明确replace。整包一次出现，不用于默认逐层建模；创建产品优先按层调用kap_edit_stage。',{project:projectSchema,projectId:idSchema,replace:bool,expectedRevision:{type:'integer',minimum:0}},['project'],false,false);
tool('project_validate','检查工程结构、轮廓、引用和连接。',{},[],true);
tool('part_create','创建矩形、圆形或任意多边形薄板；角度为XYZ欧拉度。',{...partProperties,shape:choices('rectangle','circle','polygon'),width:positive,height:positive,radius:positive,segments:{type:'integer',minimum:8,maximum:256}},[]);
for(const entity of ['part','module','joint','material','asset','step','camera']){
  const idKey=`${entity}Id`;
  tool(`${entity}_list`,`列出工程中的${entity}对象。`,{},[],true);
  tool(`${entity}_get`,`读取指定${entity}对象。`,{[idKey]:idSchema},[idKey],true);
  tool(`${entity}_delete`,`删除指定${entity}，检查或清理关联引用。`,{[idKey]:idSchema},[idKey]);
}
tool('part_update','更新零件属性；锁定零件仅允许单独解锁。',{partId:idSchema,changes:objectSchema(partProperties,[])},['partId','changes']);
tool('part_duplicate','复制零件并生成新ID。',{partId:idSchema,name,offset:vec3},['partId']);
tool('part_transform','设置或增量修改位姿；增量旋转按world/local空间组合。',{partId:idSchema,position:vec3,rotation:vec3,relative:bool,space:choices('world','local')},['partId']);
tool('part_resize','按包围盒缩放轮廓、孔洞和接头本地锚点，板厚单独指定。',{partId:idSchema,width:positive,height:positive,thickness:positive},['partId']);
tool('profile_set','替换外轮廓和可选孔洞。',{partId:idSchema,outline:ringSchema,holes:rings},['partId','outline']);
const vertex={partId:idSchema,ring:choices('outline','hole'),holeIndex:{type:'integer',minimum:0},index:{type:'integer',minimum:0}};
tool('profile_vertex_add','插入轮廓顶点。',{...vertex,point:vec2},['partId','index','point']);
tool('profile_vertex_update','更新轮廓顶点。',{...vertex,point:vec2},['partId','index','point']);
tool('profile_vertex_remove','删除轮廓顶点。',vertex,['partId','index']);
tool('profile_hole_add','增加严格位于外轮廓内的孔。',{partId:idSchema,outline:ringSchema},['partId','outline']);
tool('profile_hole_update','替换孔洞轮廓。',{partId:idSchema,holeIndex:{type:'integer',minimum:0},outline:ringSchema},['partId','holeIndex','outline']);
tool('profile_hole_delete','删除孔洞。',{partId:idSchema,holeIndex:{type:'integer',minimum:0}},['partId','holeIndex']);
tool('profile_boolean','对二维轮廓进行并集或差集；拒绝分离零件。',{partId:idSchema,operation:choices('union','difference'),polygon:ringSchema},['partId','operation','polygon']);
for(const kind of ['tab','slot'])tool(`profile_${kind}_add`,kind==='tab'?'将矩形插舌与零件并为一片。':'用矩形差集生成内部槽或边缘半槽。',{partId:idSchema,center:vec2,width:positive,depth:positive,angle:num},['partId','center','width','depth']);
for(const [entity,props] of Object.entries({module:moduleProperties,joint:jointProperties,material:materialProperties,step:stepProperties,camera:cameraProperties})){
  const required=entity==='joint'?['partA','partB']:[];
  tool(`${entity}_create`,`创建${entity}并生成稳定ID。`,props,required);
  const updateProps={...props};if(entity==='module')delete (updateProps as any).partIds;
  tool(`${entity}_update`,`更新${entity}属性。`,{[`${entity}Id`]:idSchema,changes:objectSchema(updateProps,[])},[`${entity}Id`,'changes']);
}
tool('module_assign','将零件分配到模块，null表示移出模块。',{moduleId:nullable(idSchema),partIds:ids},['moduleId','partIds']);
tool('module_duplicate','复制模块、其零件与内部接头。',{moduleId:idSchema,name,offset:vec3},['moduleId']);
tool('module_transform','整体移动或旋转模块所有零件。rotation 是世界 XYZ 增量角度；先绕 pivot 旋转再加 translation，pivot 默认实际世界几何包围盒中心。保留零件本地轮廓和接头锚点；有锁定成员时整体失败，外部连接需重新检查。',{moduleId:idSchema,translation:vec3,rotation:vec3,pivot:vec3},['moduleId']);
tool('joint_align','移动一端使连接锚点重合，可选择对齐装配方向。',{jointId:idSchema,movingPart:choices('A','B'),alignRotation:bool},['jointId']);
tool('joint_check','检查连接锚点、方向以及可用的插舌截面。',{jointId:idSchema},[],true);
tool('material_assign','给指定零件应用材质。',{materialId:idSchema,partIds:ids},['materialId','partIds']);
tool('asset_create','创建本地内嵌PNG/JPEG/WebP图像资源。',assetProperties,['name','mime','dataUrl']);
tool('step_reorder','以全部步骤ID重排顺序，不改变步骤ID。',{stepIds:ids},['stepIds']);
tool('selection_set','设置当前工程的选择。',{partIds:ids},['partIds']);
tool('view_set','更新显示模式、操作柄与视图设置。',{changes:objectSchema(viewProperties,[])},['changes']);
tool('playback_set','更新装配播放状态；time单位为秒。',{changes:objectSchema(playbackProperties,[])},['changes']);
tool('measure','测量零件尺寸、净面积、体积或两世界坐标点距离。',{partIds:ids,pointA:vec3,pointB:vec3},[],true);
tool('history_get','读取可撤销和重做记录。',{},[],true);
tool('history_undo','撤销最近完整事务，revision继续递增。');
tool('history_redo','重做最近撤销事务，revision继续递增。');
const commandAlias:Schema={type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,63}$',description:'为本条命令新建的对象 ID 命名，仅供后续命令引用；同一事务内不可重复。'};
const commandSchema=objectSchema({name:idSchema,args:{type:'object',description:'领域命令参数。引用前序新建对象时使用仅含 $ref 的对象，例如 moduleId:{"$ref":"wallModule"} 或 partId:{"$ref":"wall.id"}；只允许别名或别名.id，不支持任意路径、前向引用或代码执行。'},as:commandAlias},['name','args']);
tool('batch','以单事务执行多条领域命令；任意失败完整回滚、成功后一次刷新。as 为本条新建对象设置别名，后续参数可使用 {"$ref":"别名"} 或 {"$ref":"别名.id"}。制作产品请按模块分次调用 kap_edit_stage，避免整个产品放入一次大批处理。',{commands:{type:'array',minItems:1,maxItems:1000,items:commandSchema}},['commands']);
tool('edit_stage','提交一个可见的建模阶段（如底座、墙体、屋顶），最多 50 条领域写操作。阶段内原子执行并形成一条撤销记录；成功返回后再创建下一层。必须传当前 expectedRevision；as / $ref 支持引用本阶段前序新建对象。返回精简 ID 映射与变化零件；不支持嵌套阶段、导入、生命周期、视图和文件操作。',{label:{...name,pattern:'\\S'},commands:{type:'array',minItems:1,maxItems:50,items:commandSchema}},['expectedRevision','label','commands']);
tool('settings_update','更新毫米工程设置。',{changes:objectSchema(settingsProperties,[])},['changes']);

const ajv=new Ajv({allErrors:true,strict:true});
export const validateProjectSchema=ajv.compile(projectSchema);
export const validateWorkspaceSchema=ajv.compile(workspaceSchema);
const validators=new Map(DOMAIN_TOOLS.map(t=>[t.name,ajv.compile(t.inputSchema)]));
export function validateToolArguments(name:string,args:unknown){const validate=validators.get(name);if(!validate)throw new EditorError('NOT_FOUND',`未知工具：${name}`);if(!validate(args))throw new EditorError('INVALID_ARGUMENT','工具参数不符合Schema',validate.errors?.map(e=>({path:e.instancePath,message:e.message,params:e.params})));}
