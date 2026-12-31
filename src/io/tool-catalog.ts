import { tutorialSettingsSchema } from '../core/tutorial-settings';
import type { ToolDefinition } from '../core/types';
const s = { type: 'string' };
const b = { type: 'boolean' };
const project = { projectId: s, expectedRevision: { type: 'integer', minimum: 0 } };
const file = { outputPath: s, overwrite: b };
const imageOptions = {
  cameraId: {
    type: 'string',
    description: 'auto（默认）自动全景，current 保留当前视口构图，或已保存镜头 ID。',
  },
  poseMode: {
    type: 'string',
    enum: ['assembly', 'mechanism'],
    description:
      '默认assembly装配；mechanism使用共享真实轴副运行时。pose:current省略模式时跟随当前视口模式。',
  },
  mechanismId: {
    type: 'string',
    description: '机制姿态需要已有机构ID；current可使用当前活动机构，显式ID须与当前机构一致。',
  },
  timeSec: {
    type: 'number',
    minimum: 0,
    description: '机构模式的非负秒数，相对真实设计初态；不能与装配time/stepId或current混用。',
  },
  inputAngleDeltaRad: {
    type: 'number',
    description: '机构模式相对设计初态的输入轴角增量rad；与timeSec/current互斥。',
  },
  pose: {
    type: 'string',
    enum: ['assembled', 'current'],
    description:
      '默认完整装配；current读取活动工程实际装配或机构姿态。与指定time/timeSec/stepId/输入角增量互斥。',
  },
  time: { type: 'number', minimum: 0, description: '仅装配模式：指定装配动画秒数，包括0秒初始帧。' },
  stepId: { type: 'string', description: '仅装配模式：指定步骤开始姿态。与time、pose互斥。' },
  partIds: { type: 'array', items: s, minItems: 1, uniqueItems: true },
  moduleId: s,
  transparent: b,
  background: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  labels: b,
  expectedRevision: { type: 'integer', minimum: 0 },
};
function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
  readOnly = false,
): ToolDefinition {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
  };
}
export const IO_TOOLS: ToolDefinition[] = [
  tool(
    'kap_diagnostics_read',
    '读取本机持久诊断日志的最近记录及日志目录；无需工程。由原生服务处理，即使编辑器页面掉线也能读取。仅含脱敏操作/错误/运行指标；默认100条，最大300条。',
    { limit: { type: 'integer', minimum: 1, maximum: 300 } },
    [],
    true,
  ),
  tool(
    'kap_diagnostics_export',
    '将本机已轮转的诊断日志保存为ZIP，返回真实本地路径。只打包日志，不包含工程、贴图或WebView转储；默认不覆盖，明确overwrite:true才覆盖。',
    { ...file },
    [],
  ),
  tool(
    'kap_texture_layer_import',
    '从明确本机 PNG/JPEG/WebP 路径一次添加多张独立图片图层，保留原材质基底与其他图层。side 为物理正反面；多图默认网格分布、保持比例。导入作为一个原子事务；单图20 MiB/6400万像素，本批128 MiB，每面最多32层。后续用 texture_layer_* 精确编辑。',
    {
      ...project,
      partId: s,
      side: { type: 'string', enum: ['front', 'back'] },
      inputPaths: { type: 'array', items: s, minItems: 1, maxItems: 32 },
      expectedRevision: { type: 'integer', minimum: 0 },
    },
    ['projectId', 'partId', 'inputPaths'],
  ),
  tool(
    'kap_view_focus',
    '将用户正在看的编辑器镜头聚焦到指定零件、模块或整个当前工程，并等待实际绘制；不是另建预览图。目标工程须已激活。每层创建后用此工具检查取景。',
    { ...project, partIds: { type: 'array', items: s, minItems: 1, uniqueItems: true }, moduleId: s },
    ['projectId'],
  ),
  tool(
    'kap_project_open',
    '从本地 JSON/ZIP/KAPROJ 路径打开工程，保留稳定 ID。也可按后缀调用已启用的导入器，先用 kap_import_formats 核对格式。',
    { inputPath: s, replace: b },
    ['inputPath'],
  ),
  tool(
    'kap_project_save',
    '将指定工程及图像资源保存为 KAPROJ 或 JSON，返回实际路径和保存版本。可传 expectedRevision 防止版本误写。',
    { ...project, ...file, format: { type: 'string', enum: ['kaproj', 'zip', 'json'] } },
    ['projectId'],
  ),
  tool(
    'kap_import_svg',
    '从本地 SVG 导入闭合卡纸轮廓；SVG 坐标数值按 mm 解释，可指定缩放。',
    {
      ...project,
      inputPath: s,
      scale: { type: 'number', exclusiveMinimum: 0 },
      thickness: { type: 'number', exclusiveMinimum: 0 },
    },
    ['projectId', 'inputPath'],
  ),
  tool(
    'kap_import_image',
    '导入本地 PNG/JPEG/WebP 为工程图像资源，供材质引用。',
    { ...project, inputPath: s, name: s },
    ['projectId', 'inputPath'],
  ),
  tool(
    'kap_part_texture_import',
    '将明确本地图片直接贴到指定纸片的正面或背面；自动隔离共享材质，不修改其他纸片。',
    { ...project, partId: s, inputPath: s, side: { type: 'string', enum: ['front', 'back'] } },
    ['projectId', 'partId', 'inputPath'],
  ),
  tool(
    'kap_part_normal_import',
    '原子导入本地 PNG/JPEG/WebP 法线图（source:normal，默认）或灰度高度图（source:height）到纸片指定物理面，保留原彩色贴图并隔离共享材质。20 MiB/6400万像素；支持撤销。随后用 kap_part_normal_set 调强度、OpenGL/DirectX及可选印刷明暗；默认法线只影响3D外观，不改变刀线/板厚/物理，也不会直接印出蓝紫色法线图。',
    {
      ...project,
      partId: s,
      inputPath: s,
      side: { type: 'string', enum: ['front', 'back'] },
      source: { type: 'string', enum: ['normal', 'height'] },
      expectedRevision: { type: 'integer', minimum: 0 },
    },
    ['projectId', 'partId', 'inputPath'],
  ),
  tool(
    'kap_preview_texture',
    '明确请求将指定纸片的正面或背面裁切贴图预览返回给 AI，保留真实外轮廓和孔洞透明区。',
    {
      ...project,
      partId: s,
      side: { type: 'string', enum: ['front', 'back'] },
      maxPixels: { type: 'integer', minimum: 128, maximum: 1600 },
    },
    ['projectId', 'partId'],
    true,
  ),
  tool(
    'kap_export_cut_svg',
    '导出1:1原始轮廓草稿SVG，带编号和100mm尺；不是生产放行。正式制造请用经过完整预检的kap_export_sheet或kap_export_production。',
    { ...project, ...file, sheetWidth: { type: 'number', minimum: 100, maximum: 3000 } },
    ['projectId'],
  ),
  tool('kap_export_bom', '导出 UTF-8 CSV 零件清单，含模块、尺寸、厚度、材质。', { ...project, ...file }, [
    'projectId',
  ]),
  tool('kap_export_glb', '导出当前装配姿态为 GLB 三维模型。', { ...project, ...file }, ['projectId']),
  tool(
    'kap_export_image',
    '实际渲染并保存 PNG/JPEG/WebP 图片，返回本机路径、尺寸、姿态与可见零件；默认 1600×1200 PNG、自动全景、完整装配、无编号。outputPath 指定保存文件，默认不覆盖。current 镜头/姿态仅可用于活动工程；partIds 与 moduleId 互斥。PNG/WebP 可透明，JPEG 须不透明。若要让 AI 直接看到图片，用 kap_preview_image。',
    {
      ...project,
      ...file,
      ...imageOptions,
      width: { type: 'integer', minimum: 16, maximum: 4096 },
      height: { type: 'integer', minimum: 16, maximum: 4096 },
      format: { type: 'string', enum: ['png', 'jpeg', 'webp'] },
      quality: { type: 'number', minimum: 0.01, maximum: 1 },
    },
    ['projectId'],
  ),
  tool(
    'kap_export_video',
    '确定性逐帧渲染装配或机构运转为MP4，实际帧率不依赖实时预览卡顿。默认1280×720/30fps/12Mbps；poseMode默认assembly，范围在装配时间轴内；mechanism须有mechanismId，startTime/endTime为机构秒数，可显式导出区间，未指定endTime时使用共享运行时完整姿态周期或明确驱动周期；有限行程默认导出真实完整有符号时间范围，正反端点不伪循环。真实Part/SHA不变，每帧只采样运行位姿；固定镜头一次适配解析保守完整运动包络，不能用稀疏取帧截断运动。cameraId保留方向与投影，current取当前视口方向。推荐background:true立即返回jobId并status/cancel；只有completed/result表示真实文件保存成功。',
    {
      ...project,
      ...file,
      poseMode: { type: 'string', enum: ['assembly', 'mechanism'] },
      mechanismId: s,
      width: { type: 'integer', minimum: 256, maximum: 3840, multipleOf: 2 },
      height: { type: 'integer', minimum: 256, maximum: 2160, multipleOf: 2 },
      fps: { type: 'integer', minimum: 1, maximum: 60 },
      bitrateMbps: { type: 'number', minimum: 1, maximum: 50 },
      startTime: { type: 'number' },
      endTime: { type: 'number' },
      cameraId: s,
      background: b,
      expectedRevision: { type: 'integer', minimum: 0 },
    },
    ['projectId'],
  ),
  tool(
    'kap_export_video_cancel',
    '取消指定工程的视频任务。可传 jobId 精确匹配，已开始写入的任务不可取消。未运行返回 0。',
    { projectId: s, jobId: { type: 'string', minLength: 1 } },
    ['projectId'],
  ),
  tool(
    'kap_export_video_status',
    '查询视频导出作业的阶段、进度和耗时；完成后提供真实保存路径，失败提供原因。jobId省略时返回该工程最新任务；只保留最近20个已完成记录。可在导出期间立即查询，不等待普通写命令。',
    { projectId: s, jobId: { type: 'string', minLength: 1 } },
    ['projectId'],
    true,
  ),
  tool(
    'kap_preview_image',
    '实际渲染 PNG 并以 MCP ImageContent 返回给 AI，可直接检查外观/装配；不是文件路径或 JSON 中的图片。默认 1000×750、自动全景、完整装配。可选 current/保存镜头、指定零件或模块、时间/步骤、透明背景、编号；参数与 kap_export_image 一致。无落盘且不修改当前视角或播放状态。',
    {
      ...project,
      ...imageOptions,
      width: { type: 'integer', minimum: 16, maximum: 1600 },
      height: { type: 'integer', minimum: 16, maximum: 1600 },
    },
    ['projectId'],
    true,
  ),
  tool(
    'kap_preview_tutorial',
    '按工程模板预览指定页，返回 PNG、实际毫米宽高、预览 DPI 和总页数，页码从 1 开始。可用 tutorial 试排，既不写文件也不更改工程。',
    {
      ...project,
      tutorial: tutorialSettingsSchema,
      page: { type: 'integer', minimum: 1 },
      includeModules: b,
    },
    ['projectId'],
    true,
  ),
  tool(
    'kap_export_tutorial',
    '按工程模板导出离线 HTML 或 PDF 说明书。可用 tutorial 临时覆盖模板、纸张与参数，不影响工程。先用 kap_tutorial_templates 查参数。',
    {
      ...project,
      ...file,
      format: { type: 'string', enum: ['html', 'pdf'] },
      tutorial: tutorialSettingsSchema,
      includeModules: b,
      dpi: { type: 'integer', minimum: 72, maximum: 240 },
    },
    ['projectId'],
  ),
  tool(
    'kap_load_example',
    '建立独立示例工程，现有工程保持可用。projection 是五舌待开孔练习，先调用 kap_projection_preview。默认ruins是旧结构参考；validated-house是六片胶接生产样件。gear-slider为107全板件6:1齿轮滑块，gear-internal/rack/planetary/fourbar/cam为真实公共机架的内齿/齿条/行星/四杆/凸轮。机构示例通过真实kap_edit_stage逐层生成Part/stock/胶面/轴副/配方及每片装配步骤，界面显示阶段，不整包import冒充建模。返回真实IDs/阶段及装配证据；理想运动/软件资料不等于整机受载或实物生产通过。AI常规建模仍使用edit_stage分阶段操作。',
    {
      preset: {
        type: 'string',
        enum: [
          'ruins',
          'validated-house',
          'projection',
          'gear-slider',
          'gear-internal',
          'gear-rack',
          'gear-planetary',
          'gear-fourbar',
          'gear-cam',
        ],
      },
    },
    [],
  ),
];
