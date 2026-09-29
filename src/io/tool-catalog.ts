import type {ToolDefinition} from '../core/types';
const s={type:'string'},b={type:'boolean'},n={type:'number'};
const project={projectId:s},file={outputPath:s,overwrite:b};
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]=[],readOnly=false):ToolDefinition{return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint:false}};}
export const IO_TOOLS:ToolDefinition[]=[
 tool('kap_project_open','从明确本地 JSON/ZIP/KAPROJ 路径打开工程，保留稳定 ID。',{inputPath:s,replace:b},['inputPath']),
 tool('kap_project_save','保存当前工程为包含全部图像资源的 KAPROJ/ZIP 或 JSON；返回实际本机路径。',{...project,...file,format:{type:'string',enum:['kaproj','zip','json']}},['projectId']),
 tool('kap_import_svg','从本地 SVG 导入闭合卡纸轮廓；SVG 坐标数值按 mm 解释，可指定缩放。',{...project,inputPath:s,scale:{type:'number',exclusiveMinimum:0},thickness:{type:'number',exclusiveMinimum:0}},['projectId','inputPath']),
 tool('kap_import_image','导入本地 PNG/JPEG/WebP 为工程图像资源，供材质引用。',{...project,inputPath:s,name:s},['projectId','inputPath']),
 tool('kap_part_texture_import','将明确本地图片直接贴到指定纸片的正面或背面；自动隔离共享材质，不修改其他纸片。',{...project,partId:s,inputPath:s,side:{type:'string',enum:['front','back']}},['projectId','partId','inputPath']),
 tool('kap_preview_texture','明确请求将指定纸片的正面或背面裁切贴图预览返回给 AI，保留真实外轮廓和孔洞透明区。',{...project,partId:s,side:{type:'string',enum:['front','back']},maxPixels:{type:'integer',minimum:128,maximum:1600}},['projectId','partId'],true),
 tool('kap_export_cut_svg','导出 1:1 毫米刀线 SVG，带零件编号和100 mm比例尺。',{...project,...file,sheetWidth:{type:'number',minimum:100,maximum:3000}},['projectId']),
 tool('kap_export_bom','导出 UTF-8 CSV 零件清单，含模块、尺寸、厚度、材质。',{...project,...file},['projectId']),
 tool('kap_export_glb','导出当前装配姿态为 GLB 三维模型。',{...project,...file},['projectId']),
 tool('kap_export_image','生成当前工程的 PNG 渲染。默认只返回文件路径，不返回内嵌图片。',{...project,...file,width:{type:'integer',minimum:256,maximum:4096},height:{type:'integer',minimum:256,maximum:4096},cameraId:s,transparent:b},['projectId']),
 tool('kap_preview_image','明确请求将当前工程预览作为内嵌图片返回给 AI 客户端。',{...project,width:{type:'integer',minimum:256,maximum:1600},height:{type:'integer',minimum:256,maximum:1600},cameraId:s},['projectId'],true),
 tool('kap_export_tutorial','根据工程当前模块和步骤生成带编号、箭头的离线 HTML 或 A3 PDF 拼装教程。',{...project,...file,format:{type:'string',enum:['html','pdf']}},['projectId']),
 tool('kap_load_example','载入内置31件废墟示例到新的独立工程，现有工程保持可用。',{},[]),
];
