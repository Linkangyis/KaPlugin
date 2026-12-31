# 通过 MCP 制作、检查和导出卡纸产品

以下假设客户端解压到 `C:\KaPluginEditor\KaPluginEditor.exe`。先手动打开客户端，再让 AI 使用 `kaplugin-editor-local` 服务；工具不会自动启动窗口。配置样例是发布目录中的 `mcp-config.example.json`，不会自动写入用户全局配置。

```json
{
  "mcpServers": {
    "kaplugin_editor": {
      "command": "C:\\KaPluginEditor\\KaPluginEditor.exe",
      "args": ["--mcp"]
    }
  }
}
```

## 协议与返回约定

支持官方 MCP Go SDK 的 STDIO 协议。兼容会话可发送 `initialize`，协商 `2025-11-25` 后发送 `notifications/initialized`。通过 `tools/list` 枚举实际目录并处理 `nextCursor`；详细参数以当前 `inputSchema` 为准，生成目录见 `mcp-tool-index.md`。

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"my-client","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"kap_project_list","arguments":{}}}
```

每次调用等待相同请求 ID 的响应后再决定下一步。正常工具数据位于 `structuredContent`；工具失败为 `isError:true`，并带 `{error:{code,message,details?}}`，这与顶层 JSON-RPC 协议错误不同。没有客户端是 `EDITOR_NOT_STARTED`，主机已启动但页面没有连接是 `EDITOR_OFFLINE`。超时和断线的写入不自动重试；先重新查询项目状态。

所有尺寸单位为 mm，XYZ 旋转单位为度。新建对象返回稳定 `id`、`projectId`、`revision`，后续调用必须使用真实返回 ID。示例中的 `$project`、`$base`、`$upright` 等仅表示这些已返回 ID，不是工具接受的字面值。

## 同一层创建两块板和接头

以下示例适用于 v0.2.2。先建空工程，用 `kap_scene_query` 取真实 ID 和版本，替换示例中的 `projectId` 与 `expectedRevision`。先把这份参数交给 `kap_stage_preview`，确认生成的孔和接头符合预期，再用相同的参数调用 `kap_edit_stage`。正式提交可另加一个唯一的 `requestId`。

```json
{
  "projectId": "替换为真实工程ID",
  "expectedRevision": 0,
  "label": "底座与立板",
  "commands": [
    {"name":"kap_part_create","as":"wall","args":{"code":"A1","width":40,"height":50,"thickness":2,"position":[0,27,0]}},
    {"name":"kap_part_create","as":"base","args":{"code":"B1","width":120,"height":100,"thickness":2,"rotation":[-90,0,0],"position":[0,1,0]}},
    {"name":"kap_connector_create","as":"foot","args":{"partA":{"$ref":"wall"},"partB":{"$code":"B1"},"edgeIndex":0,"offset":20,"width":10,"depth":2,"clearance":0.2}},
    {"name":"kap_step_create","args":{"name":"立板插到底座上","partIds":{"$ref":"foot.partIds"}}}
  ]
}
```

- 立板下边在 Y=2 mm，与底座上表面齐平。接头生成 10 × 2 mm 插舌、10.2 × 2.2 mm 槽和一条有效连接。`foot` 是接头 ID，还可以读取 `foot.jointId`、`foot.partA`、`foot.partB`、`foot.partIds`。按编号取零件必须唯一。别名只在本次事务内有效，进入下一层要用提交结果的 `idMap` 或重新查询。
- 已有零件可用 `kap_scene_query` 配合 `includeEdges`、`includeJoints`、`selectedOnly`、`stockId` 筛选和查边，翻页带上 `expectedRevision`。用 `kap_connector_preview` 试配两片已存在的板。正交接头的 `offset` 从所选直边起点向终点量，省略取中点。也可用 `edgeCenter` 指定局部中心，两种方式二选一。已有插舌或斜面应走投影流程。
- `kap_edit_stage` 和 `kap_batch` 也可以直接传 `dryRun:true`。试算校验几何、锁定、版本和引用，返回临时 ID，不触发提交钩子，不改变历史，不替代生产检查。默认阶段返回精简结果，批处理保留完整结果，均可用 `compact` 指定。
- `kap_tool_search` 的 `stageable`、`batchable`、`acceptsAlias`、`outputRefs` 和 `lastOnly` 说明可组合性、命名输出和末条限制。设置板材和物理参数后可以在同层最后拼板。读操作、切换工程、导出、模拟和扩展命令独立调用。
- 写入断线后用 `kap_stage_status {"projectId":"实际ID","requestId":"提交时使用的标识"}` 确认。每个打开的工程保留本会话最近 100 条带标识的成功提交回执。相同标识再次提交会被拒绝，撤销后也一样。`stale:true` 表示工程已有后续变化。替换、关闭工程或重启会清除回执，`found:false` 时先核对场景与历史，禁止盲目重发。

## 从空工程建立两片插接玩具

AI 建模优先使用 **查询→完成一层→观察→继续下一层**，让每一步都成为真正可编辑、可撤销的工程状态。`kap_project_import_data` 用于载入已有完整工程；`kap_batch` 是一次提交的原子事务，把整套模型塞进一批会一次性出现。

先调用 `kap_scene_query {}` 取得活动工程、当前 `revision`、模块和零件摘要。按编号精确查询用 `codes:["P01"]`，按名称搜索用 `query:"墙"`；结果默认每页 30 件，不包含图像和轮廓。需要修改某几件轮廓时传它们的 `partIds` 和 `includeGeometry:true`。编号重复会列出候选 ID，不能任取一件。

每层用一次 `kap_edit_stage`，最多 50 条领域写操作，必须提供刚读取的 `expectedRevision`。下面的 `$project` 与 `$revision` 需要替换为查询实际返回值：

```json
{
  "name": "kap_edit_stage",
  "arguments": {
    "projectId": "$project",
    "expectedRevision": "$revision",
    "label": "底座层",
    "commands": [
      {"name":"kap_module_create","as":"base","args":{"name":"底座"}},
      {"name":"kap_part_create","as":"floor","args":{"name":"底板","width":140,"height":100,"rotation":[-90,0,0],"position":[0,1,0],"moduleId":{"$ref":"base"}}}
    ]
  }
}
```

`as` 为新建对象的 ID 起一个本次阶段内的别名，后面的参数可以用 `{"$ref":"floor"}` 或 `{"$ref":"floor.id"}` 引用；只允许引用前面已经创建的对象。回执 `idMap` 返回真实 ID，下一层使用这个 ID 和新的 `revision`。每层提交后界面选择本次变化的零件，并等待实际绘制；`presentation.status` 单独表示显示结果。若 `presentation` 失败但已经返回新版本，创建仍已提交，应检查视图而不是重复创建。

失败只回滚当前层，之前的层保留；撤销一次也只撤销一层。同一阶段内或阶段之间都可使用 `kap_connector_create`，它会原子生成双方真实孔槽。生产结构未完成时不必每层调用完整生产门禁，可按需用 `kap_project_validate`、`kap_joint_check` 或 `kap_assembly_check` 检查局部问题。

`kap_module_transform` 接受模块 ID、世界平移增量 `translation`、世界旋转增量 `rotation` 和可选旋转中心 `pivot`，用于整体调整一层；默认绕该模块实际几何包围盒中心旋转，再平移。锁定成员会使整个操作失败，与模块外的连接会提示重新检查。`kap_view_focus {projectId,moduleId}` 或 `{projectId,partIds}` 聚焦用户当前镜头；省略两者聚焦全工程。需要 AI 查看图像时再明确调用 `kap_preview_image`。

依次调用以下工具，不依赖内置示例或界面选中状态：

```json
{"name":"kap_project_create","arguments":{"name":"自制插接观测台"}}
{"name":"kap_part_create","arguments":{"projectId":"$project","name":"观测台底座","code":"OBS-B01","shape":"rectangle","width":140,"height":100,"thickness":2,"position":[0,1,0],"rotation":[-90,0,0]}}
{"name":"kap_part_create","arguments":{"projectId":"$project","name":"观测立牌","code":"OBS-U01","shape":"rectangle","width":80,"height":60,"thickness":2,"position":[0,32,0],"rotation":[0,0,0]}}
{"name":"kap_connector_create","arguments":{"projectId":"$project","partA":"$upright","partB":"$base","name":"立牌与底座插接","edgeCenter":[0,-30],"width":16,"depth":2,"angle":-90,"clearance":0.2}}
{"name":"kap_joint_create","arguments":{"projectId":"$project","name":"立牌肩部点胶","type":"glue","partA":"$base","partB":"$upright","anchorA":[30,0,1],"anchorB":[30,-30,0],"clearance":0.15}}
```

底座在XZ平面，厚度2 mm，底面Y=0、上表面Y=2。立牌在XY平面，下边缘高度Y=2。2 mm深的插舌底端与底座下表面齐平，不穿入地面。`clearance` 是总间隙。连接工具检查两片是否正交、接触位置、轮廓和槽口有效性；失败会完整回滚。胶接记录表示实际装配中在肩部点胶并等待固化。

```json
{"name":"kap_module_create","arguments":{"projectId":"$project","name":"观测台组件","color":"#367f92"}}
{"name":"kap_module_assign","arguments":{"projectId":"$project","moduleId":"$module","partIds":["$base","$upright"]}}
{"name":"kap_material_create","arguments":{"projectId":"$project","name":"海蓝印刷卡纸","type":"paper","color":"#367f92","backColor":"#8abbc5","edgeColor":"#cbb693","roughness":0.8}}
{"name":"kap_material_assign","arguments":{"projectId":"$project","materialId":"$material","partIds":["$base","$upright"]}}
{"name":"kap_step_create","arguments":{"projectId":"$project","name":"放置底座","partIds":["$base"],"direction":[0,1,0],"distance":25,"duration":1.2}}
{"name":"kap_step_create","arguments":{"projectId":"$project","name":"插入立牌","partIds":["$upright"],"direction":[0,1,0],"distance":65,"duration":1.5,"notes":"对准槽口后竖直插入。"}}
```

## 轮廓、资源与更多编辑能力

任意薄板可使用 `kap_part_create` 的 `shape:"polygon"` 和 `outline:[[x,y],...]` 创建。`kap_profile_set` 替换轮廓；`kap_profile_vertex_add/update/remove` 调整顶点；`kap_profile_hole_add/update/delete` 管理孔洞；`kap_profile_tab_add`、`kap_profile_slot_add` 或 `kap_profile_boolean` 制作局部几何。槽和孔必须满足几何检查，分离成多片的布尔结果会拒绝。

```json
{"name":"kap_profile_hole_add","arguments":{"projectId":"$project","partId":"$upright","outline":[[-8,10],[8,10],[8,20],[-8,20]]}}
{"name":"kap_part_transform","arguments":{"projectId":"$project","partId":"$upright","position":[0,32,0],"rotation":[0,0,0]}}
{"name":"kap_part_resize","arguments":{"projectId":"$project","partId":"$upright","width":90,"height":70,"thickness":2}}
{"name":"kap_import_svg","arguments":{"projectId":"$project","inputPath":"D:\\Designs\\shape.svg","scale":1,"thickness":2}}
{"name":"kap_import_image","arguments":{"projectId":"$project","inputPath":"D:\\Designs\\print.png","name":"正面印刷"}}
{"name":"kap_material_update","arguments":{"projectId":"$project","materialId":"$material","changes":{"type":"image","textureAssetId":"$asset","textureScale":[1,1],"textureRotation":0}}}
{"name":"kap_part_texture_import","arguments":{"projectId":"$project","partId":"$base","inputPath":"D:\\Designs\\back-print.png","side":"back"}}
```

这些是独立能力示例，不应在上面的已对准装配中随意缩放后继续假设连接有效。几何或厚度修改后重新调用 `kap_joint_check` 与 `kap_project_validate`。各类对象均有 list/get/create/update/delete；复制使用 `kap_part_duplicate`、`kap_module_duplicate`。删除操作会检查或清理相关引用。

`kap_part_texture_import` 直接将本机图像贴到指定纸片的front/back；如果纸片共享材质，会为目标纸片隔离材质，避免改变其他零件。需要给多片共同换图时，才使用资源导入和显式共享材质更新。

贴图滤镜通过 `kap_material_update` 的 `changes.textureFilters` / `changes.backTextureFilters` 设置，例如 `{"textureFilters":{"brightness":0.8,"contrast":1.1,"saturation":0.6}}`。数值是 0–3 的倍率（1 表示界面 100%），字段逐项合并，正反面独立。直接更新共用材质会影响全部引用者，若只调整一片，应先复制材质并赋给目标片件；原始图像资源不改写。

## 内置材质与可编辑图片图层

先用 `kap_material_preset_list` 查询内置材质 ID 和分类，再用 `kap_material_preset_apply` 替换所选零件的基础外观，叠加图片保持不变。普通图片资源与图层均存入工程包，UI 与 MCP 使用相同事务。下面的 ID 和路径需替换为实际值：

```json
{"name":"kap_material_preset_list","arguments":{}}
{"name":"kap_material_preset_apply","arguments":{"projectId":"$project","partIds":["$part"],"presetId":"oak","side":"both"}}
{"name":"kap_texture_layer_import","arguments":{"projectId":"$project","partId":"$part","side":"front","inputPaths":["D:\\Designs\\sign.png","D:\\Designs\\weathering.png"]}}
{"name":"kap_texture_layer_list","arguments":{"projectId":"$project","partId":"$part","side":"front"}}
{"name":"kap_texture_layer_update","arguments":{"projectId":"$project","partId":"$part","side":"front","layerId":"$layer","changes":{"position":[15,10],"size":[30,20],"rotation":10,"opacity":0.8,"fit":"contain"}}}
{"name":"kap_texture_layer_duplicate","arguments":{"projectId":"$project","partId":"$part","layerId":"$layer","offset":[5,-5]}}
{"name":"kap_texture_layer_reorder","arguments":{"projectId":"$project","partId":"$part","layerIds":["$bottomLayer","$topLayer"]}}
{"name":"kap_texture_layer_delete","arguments":{"projectId":"$project","partId":"$part","layerId":"$layer"}}
```

`side` 是物理正反面，不需要 AI 自行翻转 `flipPrint`。位置和尺寸为毫米，当前面包围盒中心为原点、X 右/Y 上、旋转顺时针；每张图单次贴附，不重复平铺。图层数组从底到顶；重排必须列出该面全部 ID 各一次。已有资产可直接用 `kap_texture_layer_add {assetId,...}`，无需重复导入；默认大小40×40 mm且保持比例。图层写操作会自动为目标纸片独立共享材质，保护其他纸片，遵守锁定和 `expectedRevision`。

多图导入先完成所有图片检查，再一次性创建资产和图层；失败整体回滚。图层添加/复制支持 `kap_edit_stage` 的 `as` / `$ref`。`kap_preview_texture` 返回叠加后的裁切预览，`kap_scene_query` 在使用新外观时附带 presetId 和图层数量。修改基础毫米周期可用 `kap_material_update` 的 `texturePeriodMm/backTexturePeriodMm`；正背粗糙度和金属度分别为 `roughness/metalness` 与 `backRoughness/backMetalness`。

## 相机、播放与 AI 预览

```json
{"name":"kap_camera_create","arguments":{"projectId":"$project","name":"总装镜头","position":[190,160,230],"target":[0,24,0],"projection":"perspective","zoom":1}}
{"name":"kap_view_set","arguments":{"projectId":"$project","changes":{"mode":"split","cameraId":"$camera","materialMode":"printed","labels":true}}}
{"name":"kap_selection_set","arguments":{"projectId":"$project","partIds":["$upright"]}}
{"name":"kap_playback_set","arguments":{"projectId":"$project","changes":{"playing":false,"time":1.2,"stepId":null}}}
{"name":"kap_preview_image","arguments":{"projectId":"$project","cameraId":"$camera","width":1000,"height":750}}
{"name":"kap_preview_texture","arguments":{"projectId":"$project","partId":"$base","side":"back","maxPixels":640}}
```

只有明确调用 `kap_preview_image` 或 `kap_preview_texture` 才会返回真正的 MCP PNG `ImageContent` 供 AI 查看。前者显示整体产品，后者按指定纸片正反面裁切，保留外轮廓及孔洞透明区。默认的工程读取、保存和导出返回结构化数据、资源摘要或本机文件路径，不自动返回图像。预览的大段 base64 从文本及 structuredContent 中移除，只存在于图像内容块；非预览工具意外返回此载荷会被代理拒绝。

## 并发保护、锁定和撤销

先读取 `kap_project_get` 得到当前 revision，重要写入传入 `expectedRevision`。版本过期返回 `REVISION_CONFLICT`。锁定零件拒绝几何和位姿修改；解锁须单独修改 `locked:false`。

```json
{"name":"kap_part_update","arguments":{"projectId":"$project","partId":"$upright","expectedRevision":12,"changes":{"locked":true}}}
{"name":"kap_part_update","arguments":{"projectId":"$project","partId":"$upright","changes":{"locked":false}}}
{"name":"kap_batch","arguments":{"projectId":"$project","commands":[{"name":"kap_part_update","args":{"partId":"$base","changes":{"notes":"已确认样板尺寸"}}},{"name":"kap_part_update","args":{"partId":"$upright","changes":{"notes":"需先试插"}}}]}}
{"name":"kap_history_undo","arguments":{"projectId":"$project"}}
{"name":"kap_history_redo","arguments":{"projectId":"$project"}}
```

批处理是单条历史记录，任一子操作失败则整体回滚。文件 IO、生命周期操作和导出不能放入原子批处理。撤销和重做不会倒退 revision，仍需重新获取最新版本。

## 生产参数、检查和实际文件

```json
{"name":"kap_manufacturing_set","arguments":{"projectId":"$project","changes":{"process":"die-cut","sheetWidth":300,"sheetHeight":220,"margin":8,"spacing":8,"bleed":2,"kerf":0,"fitClearance":0.2,"printDpi":150,"materialThickness":2}}}
{"name":"kap_layout_pack","arguments":{"projectId":"$project"}}
{"name":"kap_production_preflight","arguments":{"projectId":"$project"}}
{"name":"kap_measure","arguments":{"projectId":"$project","partIds":["$base","$upright"]}}
{"name":"kap_joint_check","arguments":{"projectId":"$project"}}
```

检查有 error 时先修复。激光模式才使用实测 kerf 补偿；模切模式 kerf 为 0。`kap_layout_set` 可显式编辑板号、位置和 0/90 度旋转，但仍会检查边界与重叠。参数和检查不替代实际板材、机器及配合试样。

旁注编号通过同一制造接口配置：`kap_manufacturing_set` 的 `changes:{"partLabels":true,"labelFontSizeMm":2.5}`。编号沿用 `part.code`，印在零件图案、出血和刀线之外的留白处；正反页保持可读，与说明书对应。设置后调用 `kap_layout_pack` 预留空间。`PRINT_LABEL_NO_SPACE` 表示现有排版无法安全放号，应调整排版或字号后重检。生产 ZIP 的 `print-labels.json` 给出每个零件编号的正反页毫米坐标。

```json
{"name":"kap_project_save","arguments":{"projectId":"$project","format":"kaproj","outputPath":"D:\\Designs\\observatory.kaproj"}}
{"name":"kap_export_image","arguments":{"projectId":"$project","width":1600,"height":1200,"cameraId":"$camera","outputPath":"D:\\Designs\\observatory.png"}}
{"name":"kap_export_cut_svg","arguments":{"projectId":"$project","sheetWidth":320,"outputPath":"D:\\Designs\\cut.svg"}}
{"name":"kap_export_sheet","arguments":{"projectId":"$project","sheet":0,"format":"dxf","outputPath":"D:\\Designs\\sheet-1.dxf"}}
{"name":"kap_export_bom","arguments":{"projectId":"$project","outputPath":"D:\\Designs\\parts.csv"}}
{"name":"kap_export_glb","arguments":{"projectId":"$project","outputPath":"D:\\Designs\\observatory.glb"}}
{"name":"kap_export_tutorial","arguments":{"projectId":"$project","format":"pdf","outputPath":"D:\\Designs\\assembly.pdf"}}
{"name":"kap_export_production","arguments":{"projectId":"$project","outputPath":"D:\\Designs\\production.zip"}}
```

指定文件夹须存在，已有文件默认拒绝覆盖。确有覆盖意图时显式传入 `overwrite:true`。省略 `outputPath` 时，按「文件 → 应用配置 → 路径」中的分类目录保存，未指定分类时使用默认导出目录。初始默认值为 `%LOCALAPPDATA%\KaPluginEditor\exports`。以工具回执中的 `path` 为准。参考 `D:\XListCom\EditorMOX\Ht` 为只读，导出到其内部会返回 `READ_ONLY_REFERENCE`。

KAPROJ 保存全部工程与图像资源。完整生产 ZIP 包括印刷、切割、BOM、工程、工艺、校准和装配说明相关文件，以实际清单为准。重开保存包使用：

```json
{"name":"kap_project_close","arguments":{"projectId":"$project"}}
{"name":"kap_project_open","arguments":{"inputPath":"D:\\Designs\\observatory.kaproj"}}
```

如果同 ID 工程已经打开，先激活现有项目，或明确使用 `replace:true`。保存再重开应保留工程及实体稳定 ID。

## 可重放产品验收

在静态构建完成后运行：

```powershell
# 从源码根目录验证便携包
node scripts/mcp-product-check.mjs --executable .\tmp\portable\KaPluginEditor\KaPluginEditor.exe --static-dir .\tmp\portable\KaPluginEditor\static
```

测试启动自己的隐藏 `--serve` 主机和 `--mcp` 子进程，使用隔离 Playwright 浏览器打开真实产品页面。所有领域编辑走真实 STDIO 工具，HTTP 轮询由产品前端完成；不会调用内置示例，也不修改全局 MCP 配置或正常客户端数据。

测试数据位于 `tmp/test-host/<本轮ID>`；场景位于 `test/mcp-product-scenario.json`；结果、完整工具协议记录与文件摘要位于 `test/mcp-product-report.json`。图像内容块仅记录大小与哈希，发现令牌从报告中去除。测试检查实际文件签名、PNG 非空渲染、GLB 网格、PDF 页面、生产包条目、原始工程重开一致性、界面对象可见、引用目录写保护，以及锁定/过期版本/事务回滚。进程退出时关闭浏览器和测试主机。

当前测试结果以报告的 `passed` 为准，不能只凭某个工具返回成功宣称整体验收通过。

2026-09-30（本地时间）最新实测通过 12 项检查，工具目录共 95 项。自建场景得到有效 KAPROJ、960×720 PNG、毫米 SVG/DXF、两零件 CSV、含两片网格的 GLB、3 页教程 PDF，以及包含 16 个文件的生产 ZIP。生产检查为 `valid:true`、`diagnostics:[]`。普通工程/状态读取的资源摘要、显式 MCP 图像、完整工程和原始图像字节重开、界面显示与参考目录写保护均已验证。

新增验证通过本机路径导入底板背面纹理，确认共享材质被隔离而另一零件未改变。`kap_preview_texture` 实际返回640×457 PNG，其中291,648个不透明像素、666个透明像素，真实插槽中心alpha为0；文本内容块和普通JSON不包含预览base64。

成功运行目录：`tmp/test-host/2026-09-29T16-43-13-334Z-c1cd7d`，界面截图为其中 `mcp-created-product.png`。故意触发参考目录禁止写入的 HTTP 400 会由浏览器记录错误行；测试按精确的被拒绝请求路径把这一行列入 `expectedConsoleErrors`，其他控制台错误及运行异常均为零。


装配视频现支持逐帧 MP4 导出、原生保存路径、进度取消及 MCP 后台任务，详见[装配视频说明](video-export.md)。


单工程支持多种实体板材。可在 **生产 → 板材管理** 分配，每种板材独立拼板并按标识输出自己的正反PDF和刀线文件夹，详见[多板材生产](multiple-stocks.md)。


法线凹凸、灰度高度图和可选印刷明暗请见[法线系统](normal-maps.md)。


每板目录包含 SVG、DXF、AI 刀线和正反面 TIFF。需要 CDR 时先[安装独立扩展](cdr-export.md)，再用 `kap_export_formats` 确认 `cdr` 可用。按订单要求向 `kap_export_production` 传入 `requiredFormats: ["cdr"]`，可阻止缺少该格式的生产包导出。详见[生产文件格式](production-art-files.md)。
