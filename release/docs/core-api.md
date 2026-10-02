# Core API

`src/core/engine.ts` 是 UI 和 MCP 的共享领域入口；不依赖 DOM，不执行文件 IO，不启动窗口。角度统一为 **XYZ 欧拉角度（度）**，所有长度为 **mm**，装配 `duration` 和播放 `time` 为 **秒**。类型以 `src/core/types.ts` 为准。

## Engine

```ts
const engine = new EditorEngine(initialWorkspace?);
engine.state;                         // WorkspaceState 深拷贝
engine.activeProject;                 // Project 深拷贝，或 null
engine.getProject(projectId?);        // 省略 ID 时读取活动工程；没有活动工程时抛错
engine.subscribe(state => render(state)); // 返回 unsubscribe，不立即触发首次回调
engine.subscribe(renderProject, {transient:false}); // 只订阅完整工程/生命周期通知
engine.subscribeTransient(change => renderInteraction(change)); // 仅选择、视图、播放的小型快照
await engine.execute(name, args);     // Promise，所有命令在同一队列中串行
engine.markSaved(projectId, revision);
engine.isDirty(projectId);
engine.hydrate(workspace);            // 校验后替换工作区并清空内存历史/保存标记
engine.tools;                        // 领域工具定义深拷贝
```

`DOMAIN_TOOLS` 同时从 `engine.ts` 和 `schema.ts` 导出，当前共有 **82 个有实际实现的领域工具**。`schema.ts` 是输入 Schema 的唯一来源，内部 Ajv 与对外工具目录使用相同定义。每个对象 Schema 均拒绝未知字段。发布工具目录应从此数组加上 IO/制造/渲染工具生成，不要另维护一份手写参数表。

`execute` 捕获调用时的参数副本，外部随后修改参数不影响已入队操作。返回值、state、getProject、订阅消息均为独立快照，调用方不能绕过命令修改权威数据。

交互热点使用 `subscribeTransient`，其数据为 `projectId/command/selection/view/playback`，不含工程或图片。播放、视图和选择仍通过同一命令队列，检查参数、版本、活动工程和引用；已验证且未改变的工程无需重新复制、校验或解码贴图。普通 `subscribe` 保留原有完整快照行为，编辑器界面主动使用 `{transient:false}` 避免拖动时的大数据复制。时间拖动按帧合并到最新输入，松手提交准确值；MCP 写操作不合并。

## 公共参数和返回值

- 工程域读写均使用明确的 `projectId`；`kap_project_create` 与新文件导入除外。
- 写工具支持可选 `expectedRevision`。与当前工程版本不一致时抛出 `REVISION_CONFLICT`，不执行操作。
- 实体 ID 字段为 `partId`、`moduleId`、`jointId`、`materialId`、`assetId`、`stepId`、`cameraId`。
- 新建返回 `{id, part|module|joint|material|asset|step|camera, projectId, revision}`。读取和更新返回同名实体字段；列表返回 `{items, parts|modules|..., projectId, revision}`。
- 更新工具统一使用 `{changes:{...}}`，不接受改写实体 ID。create 的属性平铺在参数对象中。
- `kap_get_state` 直接返回 WorkspaceState；`kap_project_get` 返回 `{project,id,projectId,revision}`；`kap_get_capabilities` 返回工具目录与单位约定。
- 错误为 `EditorError`，具备 `code/message/details?`。常见 code：`INVALID_ARGUMENT`、`INVALID_GEOMETRY`、`INVALID_REFERENCE`、`NOT_FOUND`、`LOCKED`、`REVISION_CONFLICT`、`PROJECT_EXISTS`。

## 工程与会话

| 工具 | 参数或行为 |
|---|---|
| `kap_get_state`, `kap_get_capabilities`, `kap_project_list` | 无参数。列表提供 id、name、revision、partCount、dirty，不复制完整图片。 |
| `kap_project_create` | `{name?}`；新建空白毫米工程，带一种默认纸张材质并激活。 |
| `kap_project_get`, `kap_project_validate` | `{projectId}`；validate 返回结构、几何、引用及连接诊断。 |
| `kap_project_update` | `{projectId,changes:{name?,manufacturing?,layout?}}`；制造与排版对象按完整类型提供。 |
| `kap_project_activate`, `kap_project_close` | `{projectId}`；切换/关闭时清理选择、相机和播放引用；是否提示未保存由 UI 决定。 |
| `kap_project_import_data` | `{project,projectId?,replace?,expectedRevision?}`，见下文。 |
| `kap_settings_update` | `{projectId,changes:{defaultThickness?,clearance?,gridSize?,snap?,background?,units?}}`，units 仅允许 mm。 |

文件首次打开省略 `projectId`，保留 `project.id` 和全部实体 ID，添加并激活，保存标记等于文件 revision。同 ID 已打开时默认抛出 `PROJECT_EXISTS`，明确 `replace:true` 才覆盖。若指定 `projectId`，该目标必须已存在，保留目标项目 identity/创建时间，替换内容后正常增加 revision 并支持撤销。

工程文件支持可选 `manufacturing` 与 `layout` 并完整往返。制造参数区分 `die-cut` 与 `laser`；模切 kerf 必须为 0；纸张尺寸上限 3000 mm，DPI 为整数 72–600。排版引用必须存在且不重复。`layout.sourceRevision` 与当前版本不同会产生 `LAYOUT_STALE` 警告，不把过期排版当作可直接生产的结论。保存新排版时，来源应设为本次提交后的 revision（通常为当前 revision + 1）。

## 零件和二维轮廓

`kap_part_create` 支持：

- `shape:'rectangle'`，`width/height` 默认 100/80；轮廓中心在本地原点。
- `shape:'circle'`，`radius` 默认 25，`segments` 默认 48，允许 8–256。
- `shape:'polygon'` 与 `outline`。省略 shape 且提供 outline 时自动使用 polygon。
- 可同时提供 `name/code/holes/thickness/position/rotation/moduleId/materialId/visible/locked/notes/flipPrint/printFeatures`；板厚默认取工程设置。

其余工具：

| 工具 | 额外参数 |
|---|---|
| `kap_part_list/get/update/delete` | 常规 CRUD；update 使用 changes。删除会清理模块、接头、步骤、选择和排版引用。 |
| `kap_part_duplicate` | `{partId,name?,offset?}`；新 ID、新 code，默认平移 `[10,0,0]`，副本解锁，保留原模块。 |
| `kap_part_transform` | `{partId,position?,rotation?,relative?,space?}`；relative 默认 false；增量位移/旋转按 world 或 local 组合。 |
| `kap_part_resize` | `{partId,width?,height?,thickness?}`；按本地轮廓包围盒中心缩放，孔、印刷细节及相关接头本地锚点同步变化。 |
| `kap_profile_set` | `{partId,outline,holes?}`；省略 holes 保留旧孔。 |
| `kap_profile_vertex_add/update/remove` | `{partId,ring?:'outline'|'hole',holeIndex?,index,point?}`；point 用于 add/update。 |
| `kap_profile_hole_add` | `{partId,outline}`。 |
| `kap_profile_hole_update/delete` | `{partId,holeIndex,outline?}`，outline 用于 update。 |
| `kap_profile_boolean` | `{partId,operation:'union'|'difference',polygon}`。 |
| `kap_profile_tab_add/slot_add` | `{partId,center:[x,y],width,depth,angle?}`；矩形中心与旋转角（度），分别做并集/差集。 |

外轮廓归一为逆时针，孔归一为顺时针，重复末尾闭合点移除。拒绝自交、自接触、边回折、无面积、孔越界/贴边/重叠/嵌套。边缘槽必须做差集。零件只允许一个连通区域；布尔操作若产生分片或删除整个零件会失败，不静默丢弃区域。

## 模块、连接、材质、资源、步骤、相机

材质新增可选 `presetId/backPresetId`、`texturePeriodMm/backTexturePeriodMm`、`metalness/backRoughness/backMetalness` 和 `textureLayers/backTextureLayers`。旧工程省略时保持原行为。`TextureLayer` 包含稳定 ID、名称、assetId、visible、opacity、毫米 position/size、顺时针 rotation、flipX/flipY 和 fit（contain/cover/stretch）。每面最多32层，数组底到顶，同一面ID唯一；资源引用包含隐藏图层。图片图层工具以 partId 和物理 side 为目标，必要时自动复制共享材质；通用 material_update 则仍编辑该共享材质本身。

`kap_edit_stage {projectId,expectedRevision,label,commands}` 是 AI 逐层建模入口，每次最多 50 条领域写操作，成功后真实提交一个版本和一条撤销记录。它与 `kap_batch` 都支持命令 `as` 别名以及后续参数中的 `{"$ref":"alias"}` / `{"$ref":"alias.id"}`，不允许前向引用、重复别名、嵌套批次或任意属性访问。阶段返回精简 `idMap`、新增/修改/删除零件 ID 和命令结果；普通 `kap_batch` 保留原完整结果格式。

`kap_module_transform {projectId,moduleId,translation?,rotation?,pivot?}` 对模块全部零件执行世界坐标增量，先绕 `pivot`（默认真实几何包围盒中心）旋转，再平移；零件局部轮廓和连接锚点不变。任一成员锁定时整组回滚，跨模块连接通过 `externalJointIds` 提醒重新检查。

以下每个对象都有 `kap_<entity>_create/list/get/update/delete`；asset 没有 update，修改图片应创建新资源再重新引用。

- **module**：`name/color/partIds/notes`。`kap_module_assign {moduleId:null|string,partIds}` 同时更新 module.partIds 和 part.moduleId。`kap_module_duplicate {moduleId,name?,offset?}` 复制模块、零件以及模块内部连接，返回 `idMap`。
- **joint**：`name/type/partA/partB/anchorA/anchorB/clearance/notes/tab?`；类型为 tab-slot/cross-lap/glue。create 至少需要 partA/partB。`kap_joint_align {jointId,movingPart?:'A'|'B',alignRotation?}` 默认移动 B，只平移锚点；可选旋转使用固定端坐标系的确定性方向。`kap_joint_check {jointId?}` 返回一个或全部连接检查结果。
- **material**：完整 Material 属性。`kap_material_assign {materialId,partIds}`。仍有零件引用时不能删除；工程至少保留一种材质。修改被锁定零件使用的共享材质会被拒绝。
- **asset**：`name/mime/dataUrl`，允许 PNG/JPEG/WebP，检查 MIME、Base64、文件签名及 20 MB 上限。仍被材质引用的资源不能删除。Core 为本地持久化保留原始 dataUrl；MCP 桥应对常规状态/对象响应做资源摘要，避免大段二进制文本。
- **step**：`name/partIds/direction/distance/duration/notes/cameraId`。direction 是世界方向，duration 单位秒。`kap_step_reorder {stepIds}` 必须完整且不重复列出所有步骤，保留 ID。
- **camera**：`name/position/target/projection/zoom`。删除会清理步骤和当前视图引用。

接头 `anchorA/anchorB` 是各零件本地坐标。tab-slot 可选 tab 为 `{width,depth,direction:[x,y]}`，此时 **anchorA 表示插舌中心**，direction 表示 A 本地 XY 中的插入方向。检查包含锚点距离、两板夹角、插入方向、插舌完整厚度截面在 B 孔中、depth 是否贯穿 B 板厚。没有 tab 元数据时只报告锚点/方向检查，不宣称完成截面或生产验证；边缘半槽也不应冒充闭槽通过此检查。制造预检与刀缝/公差联动由制造域完成。

## 视图、测量和历史

- `kap_selection_set {partIds}`、`kap_view_set {changes}`、`kap_playback_set {changes}` 需要先激活目标工程，只改会话状态，不增加项目 revision，不进入 undo 历史。
- `kap_measure {partIds?,pointA?,pointB?}` 返回本地尺寸、净面积、体积和世界包围盒。pointA/pointB 必须同时提供；世界点距离使用 mm。
- `kap_history_get` 返回 canUndo/canRedo 和历史标签/时间；`kap_history_undo/redo` 恢复整次事务，revision 继续增加，不恢复旧 revision。
- 每个成功的领域写入只提交一次、增加一次 revision、产生一次订阅通知。失败保持原状态、原 revision 和历史不变。内存最多保留 100 条撤销记录；没有跨进程历史恢复承诺。
- 锁定零件拒绝属性、轮廓、位姿、尺寸、模块、材质和删除操作。解锁必须单独执行 `kap_part_update changes:{locked:false}`；把解锁与其他属性修改合在一条命令中会被拒绝。

批次格式：

```ts
await engine.execute('kap_batch', {
  projectId, expectedRevision,
  commands: [
    { name: 'kap_profile_boolean', args: { partId: childId, operation: 'union', polygon: tab } },
    { name: 'kap_profile_boolean', args: { partId: hostId, operation: 'difference', polygon: slot } },
    { name: 'kap_joint_create', args: { partA: childId, partB: hostId, anchorA, anchorB } },
  ],
});
```

子命令可省 projectId，必须属于同一工程。批次执行在独立项目草稿上，统一校验后一次提交，并作为一次撤销操作。任意失败会带出子命令 index/name 并丢弃全部草稿。禁止嵌套 batch、读命令、工程生命周期、导入、undo/redo、会话视图操作和文件/渲染 IO。

## 验证

```powershell
npx tsx --test test/core.test.ts
npx tsc --noEmit
```

本次结果：15 组集成测试通过，0 失败；72 个公布工具全部实际调用。覆盖无效几何、真实 tab/slot 布尔、完整截面与错误旋转、模块复制/引用、图片数据往返、制造/排版数据、锁定、旧 revision、并发串行、原子回滚、undo/redo、状态快照隔离与所有 CRUD。

额外已执行原废墟样例转换并经正式 core 导入：31 个零件、38 个连接、8 个模块，全部通过正式 Schema/几何/引用校验。TypeScript 检查通过。文件导入导出、页面交互、制造预检与生产包还需在各自领域验收，不能由这些核心测试代替。
