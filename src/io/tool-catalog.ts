import type {ToolDefinition} from '../core/types';
const s={type:'string'},b={type:'boolean'},n={type:'number'};
const project={projectId:s},file={outputPath:s,overwrite:b};
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]=[],readOnly=false):ToolDefinition{return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:false}};}
export const IO_TOOLS:ToolDefinition[]=[
 tool('kap_texture_layer_import','从明确本机 PNG/JPEG/WebP 路径一次添加多张独立图片图层，保留原材质基底与其他图层。side 为物理正反面；多图默认网格分布、保持比例。导入作为一个原子事务；单图20 MiB/6400万像素，本批128 MiB，每面最多32层。后续用 texture_layer_* 精确编辑。',{...project,partId:s,side:{type:'string',enum:['front','back']},inputPaths:{type:'array',items:s,minItems:1,maxItems:32},expectedRevision:{type:'integer',minimum:0}},['projectId','partId','inputPaths']),
 tool('kap_view_focus','将用户正在看的编辑器镜头聚焦到指定零件、模块或整个当前工程，并等待实际绘制；不是另建预览图。目标工程须已激活。每层创建后用此工具检查取景。',{...project,partIds:{type:'array',items:s,minItems:1,uniqueItems:true},moduleId:s},['projectId']),
 tool('kap_project_open','从明确本地 JSON/ZIP/KAPROJ 路径打开工程，保留稳定 ID。',{inputPath:s,replace:b},['inputPath']),
 tool('kap_project_save','保存当前工程为包含全部图像资源的 KAPROJ/ZIP 或 JSON；返回实际本机路径。',{...project,...file,format:{type:'string',enum:['kaproj','zip','json']}},['projectId']),
 tool('kap_import_svg','从本地 SVG 导入闭合卡纸轮廓；SVG 坐标数值按 mm 解释，可指定缩放。',{...project,inputPath:s,scale:{type:'number',exclusiveMinimum:0},thickness:{type:'number',exclusiveMinimum:0}},['projectId','inputPath']),
 tool('kap_import_image','导入本地 PNG/JPEG/WebP 为工程图像资源，供材质引用。',{...project,inputPath:s,name:s},['projectId','inputPath']),
 tool('kap_part_texture_import','将明确本地图片直接贴到指定纸片的正面或背面；自动隔离共享材质，不修改其他纸片。',{...project,partId:s,inputPath:s,side:{type:'string',enum:['front','back']}},['projectId','partId','inputPath']),
 tool('kap_preview_texture','明确请求将指定纸片的正面或背面裁切贴图预览返回给 AI，保留真实外轮廓和孔洞透明区。',{...project,partId:s,side:{type:'string',enum:['front','back']},maxPixels:{type:'integer',minimum:128,maximum:1600}},['projectId','partId'],true),
 tool('kap_export_cut_svg','导出1:1原始轮廓草稿SVG，带编号和100mm尺；不是生产放行。正式制造请用经过完整预检的kap_export_sheet或kap_export_production。',{...project,...file,sheetWidth:{type:'number',minimum:100,maximum:3000}},['projectId']),
 tool('kap_export_bom','导出 UTF-8 CSV 零件清单，含模块、尺寸、厚度、材质。',{...project,...file},['projectId']),
 tool('kap_export_glb','导出当前装配姿态为 GLB 三维模型。',{...project,...file},['projectId']),
 tool('kap_export_image','生成当前工程的 PNG 渲染。默认只返回文件路径，不返回内嵌图片。',{...project,...file,width:{type:'integer',minimum:256,maximum:4096},height:{type:'integer',minimum:256,maximum:4096},cameraId:s,transparent:b},['projectId']),
 tool('kap_export_video','按固定时间逐帧渲染装配动画为 MP4，帧率不受实时预览卡顿影响。默认 1280×720、30 fps、12 Mbps、完整时间轴；宽高须为偶数，范围 0≤startTime<endTime≤总时长。AI 建议 background:true 立即返回 jobId，之后用 kap_export_video_status 查询，避免客户端长调用超时；同步默认 false。cameraId 省略自动全景，current为当前视口，其他为保存镜头ID。导出使用调用时工程快照，全应用同时仅一个视频任务；只有 completed/result 才表示保存成功。',{...project,...file,width:{type:'integer',minimum:256,maximum:3840,multipleOf:2},height:{type:'integer',minimum:256,maximum:2160,multipleOf:2},fps:{type:'integer',minimum:1,maximum:60},bitrateMbps:{type:'number',minimum:1,maximum:50},startTime:{type:'number',minimum:0},endTime:{type:'number',exclusiveMinimum:0},cameraId:s,background:b,expectedRevision:{type:'integer',minimum:0}},['projectId']),
 tool('kap_export_video_cancel','取消指定工程正在进行的视频导出，立即返回被取消任务数；未运行时返回 0。仅终止导出，不修改工程或其他文件。',{...project},['projectId']),
 tool('kap_export_video_status','查询视频导出作业的阶段、进度和耗时；完成后提供真实保存路径，失败提供原因。jobId省略时返回该工程最新任务；只保留最近20个已完成记录。可在导出期间立即查询，不等待普通写命令。',{...project,jobId:s},['projectId'],true),
 tool('kap_preview_image','明确请求将当前工程预览作为内嵌图片返回给 AI 客户端。',{...project,width:{type:'integer',minimum:256,maximum:1600},height:{type:'integer',minimum:256,maximum:1600},cameraId:s},['projectId'],true),
 tool('kap_export_tutorial','根据工程当前模块和步骤生成带编号、箭头的离线 HTML 或 A3 PDF 拼装教程。',{...project,...file,format:{type:'string',enum:['html','pdf']}},['projectId']),
 tool('kap_load_example','载入独立示例工程：ruins为未通过当前完整预检的旧结构参考；validated-house为完整预检通过的六片胶接生产样件。默认ruins，现有工程保持可用。',{preset:{type:'string',enum:['ruins','validated-house']}},[]),
];
