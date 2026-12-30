import type { PathKey } from '../bridge/application-paths';
type Entry = [PathKey, string, string];
export const common: Entry[] = [
  ['executable', 'MCP 启动程序', '用于复制给 AI 客户端的配置。留空使用当前程序。'],
  ['export', '默认导出', '未单独设置的导出类型都使用此目录。'],
  ['project', '工程文件', '打开、另存和自动导出工程时的默认目录。'],
  ['import', '素材导入', '用于导入 SVG、图片图层、纹理和法线贴图。'],
];
export const outputs: Entry[] = [
  ['production', '生产资源包', '整套生产包 ZIP，包内仍按板材分类。'],
  ['drawing', '刀线与单板', 'AI、DXF、SVG、扩展刀线和校准图。'],
  ['document', '说明书与清单', '装配说明书 PDF、HTML 和物料清单 CSV。'],
  ['image', '预览图片', 'PNG、JPEG 和 WebP。'],
  ['video', '视频', '装配和机构动画 MP4。'],
  ['model', '三维模型', '三维模型 GLB。'],
];
export const storage: Entry[] = [
  ['extensions', '扩展安装', '本地扩展包目录。切换后重启，原目录的包保留。'],
  ['extensionCache', '扩展缓存', '独立转换程序的临时文件。'],
  ['extensionDev', '扩展开发', '开发模式扫描该目录中的 .kaext 文件。'],
  ['workspace', '自动恢复', '应用后复制恢复数据和窗口布局，保留旧数据库。'],
  ['logs', '诊断日志', '新日志写入此目录，旧日志保留在原处。'],
  ['profile', 'WebView2 数据', '下次启动使用该目录。已有缓存留在原处。'],
];
