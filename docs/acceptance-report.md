# KaPlugin Editor 交付验收

验收日期：2026-10-04（香港时间）。源码 `D:\XListCom\KaPluginEditor`；最终客户端 `D:\XListCom\KaPluginUserApp`。

## 完成范围与实际证据

| 用户要求 | 已实现与验证 | 证据 |
|---|---|---|
| 每板 AI 与 TIFF 生产文件 | 每个板材sheets目录新增CUT.ai及正反无损TIFF；独立解码验证真实板幅、DPI、背翻、出血、编号及分块接缝；无外部运行依赖；原生CDR明确未提供 | `production-art-files.md`、`production-art-files-validation.json`、`test/production-art-files.test.ts` |
| 空闲与大图历史内存 | 100步撤销共享不可变图片与提交快照；静止视口/暂停时钟零RAF；58片13MB图像工程20编辑新增保留堆521→5.5MiB，随后5分钟自然idle与终点GC稳定 | `idle-memory.md`、`idle-memory-validation.json`、`test/engine-memory.test.ts`、`scripts/idle-memory-check.mjs` |
| 法线与可选印刷明暗 | 独立正背normal/height/auto/off、OpenGL/DirectX、原子导入和共享材质隔离；默认印刷不变，开启后真实PDF/PNG烘焙；3个MCP工具、实际GLB法线和工程往返 | `normal-maps.md`、`test/normal-maps-domain.test.ts`、`test/normal-map-renderer.test.ts`、`scripts/normal-mcp-scenario.mjs` |
| 复杂物理模拟的 Rust 借用错误 | 每片一个复合碰撞体，保留全部实体分块/孔槽/连续碰撞；原异常不被释放错误遮蔽，日志保留原因，未完成报告不显示伪零位移；496片工程完成计算并保留真实不稳定判定 | `physics-check.md`、`physics-compound-validation.json`、`test/physics-compound.test.ts`、`test/physics-failure.test.ts`、`test/physics-report-ui.test.ts` |
| 多板材分类生产 | 默认与自定义板材独立厚度/板幅/工艺；按标识分文件夹，各组独立正反PDF、BOM、校准和刀线；6个MCP工具及原子分配/撤销，实际A4纸墙+A3木底座预检和导出通过 | `multiple-stocks.md`、`test/multi-stock-domain.test.ts`、`test/multi-stock-manufacturing.test.ts`、`test/mixed-stock-production-browser.test.ts`、`scripts/multi-stock-mcp-scenario.mjs` |
| 持久诊断日志 | 4MiB×5轮转、脱敏、前后端操作与错误/耗时/运行指标、原生崩溃头摘要、帮助面板/路径选择ZIP、页面失联时MCP可读 | `diagnostic-logs.md`、`test/client-log.test.ts`、`scripts/diagnostics-mcp-scenario.mjs`、Go diagnostics/localapi测试 |
| 大工程检查 | 解除数量/计算次数及15/30/90秒计时终止，双层索引和流式SAT；496片940连接工程约3.11s完整通过，2万片及5万点环完整检查 | `large-geometry-validation.md`、`test/large-geometry.test.ts`、`test/assembly-worker.test.ts` |
| 图片导出与MCP预览 | PNG/JPEG/WebP、当前/保存相机、装配时间/目标范围、透明/编号、可拖配置与预览、原生选路径；实际ImageContent和三格式文件解码通过 | `image-export.md`、`scripts/image-mcp-scenario.mjs`、`test/image-plan.test.ts` |
| 自动播放与装配视频 | 58.9MB真实工程副本原生播放143.6次姿态更新/秒；720p 60fps导出3秒180帧，经FFmpeg完整解码；视频后台MCP/status/cancel及保存路径均通过 | `video-native-acceptance.json`、`video-export.md`、`test/video-export.test.ts`、`test/video-mcp-integration.test.ts` |
| 材质球与多图片元素 | 78款离线毫米材质（18款真实CC0 PBR、36款程序战场/废墟，搜索及可见区域加载）、正背独立32层、直接拖动/缩放/排序、共享材质隔离、9个新MCP工具；图层资源/DPI纳入印前检查 | `test/material-layers.test.ts`、`test/material-compositor.test.ts`、`test/material-layer-ui.test.ts`、`test/material-layer-readiness.test.ts`、`scripts/materials-mcp-scenario.mjs` |
| 高清工程时间轴拖动 | 同一58.9MB工程，5次输入从3466ms降至50.8ms；100次输入52.7ms，零大工程复制/图片解码/时间轴重建；键盘、MCP、暂停及切换工程一致 | `test/transient-performance.test.ts`、`test/timeline-interaction.test.ts`、`test/timeline-performance-optimized.json` |
| 大型生产包保存与路径选择 | 导出前弹出原生路径选择，取消不改工程；独立2 GiB写出上限、前端大小预判、失败不自动重放；重复高清贴图共享GPU Source，ZIP分块转Blob | `test/production-save-ui.test.ts`、`test/texture-memory.test.ts`、`scripts/large-production-check.mjs`、原生filestore/localapi回归 |
| AI 按层制作及局部编辑 | 126个工具；紧凑查询、阶段别名引用、单层原子提交/撤销、模块整体移动旋转、当前视口聚焦；真实MCP依次创建底座/墙体/屋顶，每层回执前完成绘制 | `scripts/mcp-staged-scenario.mjs`、`test/edit-stage.test.ts`、`test/scene-query.test.ts`、`test/mcp-product-report.json` |
| 增量视口更新 | 保留未变化纸片的网格/材质/贴图/标签；异步过期图像安全释放，最小化时不因等待帧挂起 | `test/incremental-viewport.test.ts` |
| 正反贴图滤镜 | 亮度/对比度/饱和度0–300%，源图不变，正反面独立，拖动预览与松开提交、撤销和工程往返 | `test/texture-filters.test.ts`、`test/texture-filters-browser.test.ts` |
| 先完成技术验证再开发 | 几何/ZIP/事务56项；官方MCP真实STDIO；隐藏WebView2真实WebGL2读回 | `technical-validation.md`、`proof/geometry/evidence/results.json`、`proof/native/evidence/render-probe.json` |
| 参考架构与只读约束 | Three功能模块、Go/WebView2、localapi队列、MCP代理、文件通道；617文件SHA完全一致 | `reference-architecture.md`、`reference-integrity.json` |
| 通用编辑器，可制作新的玩具 | 从空工程建凹形/圆形/矩形、修改孔与板厚，真实成对插舌/承接槽，模块、材质、步骤、镜头和变换 | `test/core.test.ts`、`test/manufacturing-connectors.test.ts`、`scripts/ui-product-check.mjs` |
| 三维效果与原Demo类型一致 | 可编辑31片废墟样例；独立新建两片观测台作为非Demo验收 | `examples/ruined-townhouse.kaproj`、`test/mcp-product-report.json` |
| 模切和激光两种生产工艺 | 实测厚度/间隙、刀缝补偿、出血/拼板、孔拓扑与细桥、实际裁切间距、首板试插条 | `test/manufacturing-model.test.ts`、`production-workflow.md` |
| 正反印刷与生产输出 | 同版正反PDF、每板SVG/DXF、BOM、工艺/检查记录、完整工程、校准条、教程ZIP；实测两种翻纸方向和90°旋转 | `test/production-export-browser.test.ts`、`test/production-export.test.ts` |
| 输出图像可印刷且无拼块接缝 | 600×450mm、300dpi、3页正面/3页背面PDF；纯色边界558,712点扫描 | `test/production-export-seams.test.ts`、`examples/ruined-townhouse-production.zip` |
| 说明书 | 按任意模块/步骤数量自动分页；31片样例输出6页A3教程和18张图 | `test/render-browser.test.ts`、`render-api.md` |
| 完整MCP控制 | 126个注册工具；领域工具逐一实际调用；真实STDIO穿过HTTP/页面/文件链路，覆盖分层建模及完整生产导出 | `mcp-tool-index.md`、`test/core.test.ts`、`test/mcp-product-report.json` |
| 纸片图片贴图与预览 | 当前纸片正背导入/拖放、共享材质隔离、独立缩放/偏移/旋转、裁切透明孔和放大；AI明确预览图像 | `scripts/texture-ui-check.mjs`（6项）、`kap_part_texture_import` / `kap_preview_texture` |
| 项目标签 | 参考式文件图标、工程名/未保存状态、独立关闭和＋新建 | `scripts/tab-check.mjs` |
| 启动Loading | 首帧显示、准备后淡出、失败重试、减少动态效果设置 | `scripts/loading-check.mjs` |
| 图标对齐 | 统一SVG与几何居中，最大化切换还原图标 | `scripts/window-icon-check.mjs` |
| 一级/二级菜单 | 互斥展开、悬停、键盘、边界翻转、点击外部/Esc/Tab/失焦关闭 | `scripts/menu-check.mjs`（8项） |
| 浮窗与文字样式 | 标题拖动/置顶/边界限制，modeless无暗罩/blur；本地工具540px紧凑专用面板 | `scripts/dialog-check.mjs --app`（11项）、`ui-fidelity-audit.md` |
| 保存/关闭与坐标工具 | 三按钮确认；取消/失败不丢工程；保存当前属性草稿、未完成窗口保护；世界/局部和自动选择/变换控件实际生效 | `scripts/editor-interaction-check.mjs`、`scripts/native-ui-check.mjs` |
| 工程持久化 | KAPROJ含图片往返；稳定ID与图像字节一致；独立原生恢复文件解决随机端口问题 | `test/mcp-product-report.json`、`test/native-ui-report.json` |
| 最终Windows客户端 | 真WebView2窗口、原生绑定、最大化/还原、关闭取消/退出、跨端口重开恢复；11项通过 | `test/native-ui-report.json` |

## 测试结果

- `npm run build`：TypeScript与Vite通过。
- `npm test`：284项全量通过，0失败；浏览器各用独立端口和依赖缓存。
- Go包测试和队列/代理race测试通过。
- 实际MCP端到端：126工具、28项通过；图像资源的常规读取为摘要，只有明确预览工具返回图片。
- 实际原生窗口：11项通过；测试实例正常退出，未关闭用户进程。
- 参考只读核对：617/617 SHA256一致，修改/缺失/新增为0。

## 发布内容

最终目录包含EXE、固定官方WebView2 Loader、离线static资源、依赖许可证、MCP JSON/TOML配置、README/使用与生产文档、可重开废墟工程和约28MB的完整示例生产ZIP。运行无需Node.js或Go工具链；系统需要WebView2 Runtime。

## 制造边界

工程和输出是真实毫米几何及印刷/裁切资料。软件检查覆盖几何、引用、版面和明确声明的接头截面，不能替代材料/设备首板验证。废墟样例中由参考图推定的锚点连接明确保留“截面未验证”警告，没有被假标为实物通过。印刷PDF为RGB，承印方需要CMYK/专色/ICC时按其印前要求处理。首次制作请检查实际厚度、刀缝、套准和试插配合。
