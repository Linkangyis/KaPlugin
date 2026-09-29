# 参考项目只读审计与新编辑器建议

审计日期：2026-09-29。参考目录：`D:\XListCom\EditorMOX\Ht`。目标目录：`D:\XListCom\KaPluginEditor`。

本次仅读取参考项目的源码、Schema 和文档；没有修改、构建或执行该目录中的脚本。以下“参考事实”来自静态源码检查，“建议”用于技术验证和后续设计，不能视作新编辑器已经实现的功能。

## 1. 结论

参考项目适合借鉴四件事：Photoshop 式工作区结构、可调分栏与时间轴、受控的本机文件桥接、由领域目录生成 MCP 工具清单。新编辑器应独立建立“卡纸零件 → 孔槽特征 → 连接 → 模块 → 步骤”的文档模型，手工界面和 AI 统一调用命令服务。

不要复制整个参考项目。它的核心对象是导入模型、爆炸动画、角色和物理模拟；卡纸编辑器的核心应是有单位、有厚度、有制造约束的可编辑设计数据。Three.js 网格应由这些数据生成，而不是成为工程唯一真相。

## 2. 参考架构事实

| 层 | 参考实现 | 可以借鉴的边界 |
| --- | --- | --- |
| 入口 | `editor.html` + `assets/editor.js`，浏览器 ES modules，Three.js 0.180.0 通过 import map/CDN 载入 | 页面入口、应用初始化与 Three.js 适配器分离 |
| 模块 | `assets/editor/` 按场景、层级、动画、材质、文件和桌面桥接拆分 | 按业务领域组织模块 |
| 状态共享 | `assets/editor-context.js` 导出可变 `api`；启动器顺序导入许多模块，模块给 `api` 挂方法 | 这是历史集成方式，不宜成为新项目的依赖模型 |
| 样式 | `editor.css` 先有旧皮肤，约 194 行开始 PS 深灰覆盖，后面再有桌面、时间轴和属性控件覆盖；`appearance.css` 最后载入 | 视觉参考应取最终覆盖规则，不只读第一个 `:root` |
| 桌面宿主 | `backApp/` 为 Go，Windows WebView2，`webview_go`，本机静态资源服务 | 窗口、文件、MCP 与前端业务分开 |
| MCP | 同一个 EXE 的 `--mcp` 模式运行 STDIO 服务；只发现已启动客户端，不自动打开窗口 | 枚举工具不启动 UI；状态错误明确区分未启动和离线 |
| 命令传输 | Go 本机 HTTP 队列 → 前端 `next()` → `tools.callTool()` → `reply()`；独立心跳 | 有请求 ID、会话、结果回执；断线不自动重放修改 |
| 文件资源 | 本机受保护 HTTP 资源流，MCP 返回资源身份或实际输出路径 | 图片/模型不塞成大段 Base64；已有文件默认不覆盖 |
| 工具目录 | 12 个领域 JSON 合并成 `tool-catalog.json` 和 `docs/mcp-tool-index.md` | 从一份声明生成注册、Schema 和文档，防止漂移 |

当前合并目录静态计数为 230 个工具；这是参考应用的能力数量，不是新编辑器的开发目标。

## 3. 最终视觉规则与布局尺寸

### 3.1 可提取为独立 token 的最终颜色

| 建议 token | 参考最终值 | 用途 |
| --- | --- | --- |
| `--app-bg` | `#1d1d1d` | 应用底色 |
| `--panel-bg` | `#2a2a2a` | 常规面板 |
| `--panel-raised` | `#383838` | 输入区、较高层表面 |
| `--viewport-bg` | `#202020` | 中央画布 |
| `--dock-content-bg` | `#292929` | 属性滚动区 |
| `--menu-bg` | `#303030` | 菜单、时间轴区块 |
| `--input-bg` | `#373737` | 表单输入 |
| `--text` | `#eeeeee` | 主要文字 |
| `--muted` | `#a4a4a4` | 次要文字 |
| `--line` | `rgba(255,255,255,.12)` | 常规分隔 |
| `--line-strong` | `rgba(255,255,255,.27)` | 强分隔 |
| `--accent` | `#55b9ee` | 选择、当前工具、焦点 |
| `--action` | `#f2a64b` | 重点动作、时间轴选中 |
| `--danger` / `--ok` | `#f27986` / `#80d39a` | 错误、连接就绪 |

建议使用统一小圆角 2–3px、1px 分隔线、常规字号 11–12px、表单高度 28–30px、树行高度 25px。最终外观不应重新出现旧版的蓝黑背景、大圆角或发光卡片。

### 3.2 工作区几何

参考 `.app` 行高依次为：菜单 29px、文档栏 44px、工具选项栏 34px、弹性工作区、时间轴默认 220px、状态栏 24px。工作区横向为：工具轨道 34px、左栏 286px、画布弹性宽度、右栏 338px。时间轴标签列 178px。

桌面最终覆盖又将左栏限制到 `clamp(190px, leftWidth, 25vw)`，右栏限制到 `clamp(250px, rightWidth, 27vw)`，画布最小 280px，时间轴限制到 `clamp(150px, timelineHeight, 42vh)`。时间轴折叠高度为 30px。分栏拖动写 CSS 变量，布局偏好保存到本机存储，并通过 `requestAnimationFrame` 合并画布尺寸更新。

建议新编辑器保留相同视觉节奏，主界面内容改为：

- 左侧两个主要标签：资源库、产品层级；层级中列出模块、零件、连接和步骤引用，可搜索、显隐、锁定。
- 中央主画布支持 3D 与平面图切换，工具包括选择、移动、旋转、尺寸/轮廓、孔槽、连接和测量。
- 右侧主要标签：属性、零件、连接、材质、步骤、教程、工程检查。只显示当前选择适用的字段，避免把工具说明塞进用户面板。
- 底部时间轴显示步骤顺序、零件动作和相机；步骤语义和连续时间分开保存。
- 预览、材质小球、零件缩略图等次级 Three.js 画布在挂载和尺寸确定后启动渲染，安排下一轮任务/帧，再以 `ResizeObserver` 处理尺寸变化。

建议样式分为 `tokens.css → shell.css → controls.css → panels.css`，正式开发时把最后生效的规则整合进对应组件，不复制参考项目的反复覆盖链。窄窗口首先折叠资源栏/时间轴或弹出属性面板；不直接照搬参考项目 980px 以下把右侧面板移到画布下方的网页规则。

### 3.3 必须注意的后续覆盖

- `editor.css` 194–410 行是 PS 主皮肤，不是文件尾最终全部规则。
- 约 530 行有 `.desktop-host` 的布局约束和窗口按钮规则。
- 约 1074 行起有动画属性面板节奏，表单行距 8px、折叠面板内容间距等。
- 时间轴命令条在后续覆盖后是 38px 高、内部控件 25px 高，早先的 31px/23px 已被覆盖。
- `appearance.css` 位于主 CSS 后；文件尾把材质面板收敛到深灰、3px 圆角、28px 折叠标题和紧凑控件。

## 4. 新项目前端组织建议

下述为职责目录建议，不要求在技术验证阶段一次性创建全部模块。

```text
src/
  app/                 启动、依赖装配、文档生命周期、选择与工作区状态
  domain/
    document/          版本化工程 Schema、迁移、稳定 ID、引用检查
    parts/             卡纸轮廓、厚度、折痕、孔槽、标签、尺寸参数
    connections/       接触面、插接/铰接/粘接约束、兼容与干涉检查
    modules/           模块定义、实例、参数、替换、引用关系
    materials/         纸材、正反面与切边、UV/印刷图案、资源引用
    steps/             装配步骤、依赖顺序、动作、可见性和镜头
    tutorials/         教程章节、说明、标注、图片、关联步骤
  commands/            查询、命令注册、事务、历史、冲突与错误
  geometry/            2D 轮廓运算、挤出/三角化、孔槽、测量；输出派生网格
  viewport/            Three 场景适配、拾取、操作柄、网格缓存、预览姿态
  ui/                  菜单、工具栏、资源树、属性、时间轴、对话框
  io/                  工程包读写、素材管理、导出适配器
  bridge/              MCP 传输适配、工具描述、作业状态
  styles/              统一 token 与组件皮肤
contracts/             领域命令 Schema、输出 Schema、能力状态
docs/                  生成的 MCP 索引、工程格式与验证证据
```

依赖方向应为 `UI/MCP → commands → domain`，几何和 Three 场景通过变更通知更新。领域层不访问 DOM 或桌面 API；Three.js 适配器不直接写工程。工程数据、选择/面板状态、临时拖动预览、导出作业各自分开。以毫米为工程默认单位，角度与坐标约定写入契约；网格顶点不替代原始轮廓与参数。

每个零件至少要能区分：定义与实例、局部二维轮廓与三维姿态、正面/反面/切边、厚度、材料、孔槽特征、连接锚点。模块引用和装配步骤引用持久化稳定 ID，不能依赖树索引或当前名称。

## 5. 手工 UI 与 AI 共用命令

### 5.1 统一执行流程

```text
菜单 / 属性输入 / 画布拖动完成 / MCP
                ↓
命令总线：name + projectId + expectedRevision + arguments
                ↓
Schema 校验 → 目标/锁定/引用/几何约束预检 → 原子提交
                ↓
文档 revision + 一条历史记录 + changedIds + 诊断
                ↓
树 / 属性 / 几何缓存 / Three 视图 / 时间轴统一刷新
```

建议结果统一返回 `{ commandId, projectId, revision, changedIds, warnings }`；查询返回分页游标及真实总数。跨对象命令先整体验证，再一次提交；中途失败不能留下半个连接或半组零件。显式提供级联删除策略，连接被引用时不能悄悄丢失关联。

画布拖动过程只更新预览，结束时提交一个命令；撤销一次即可恢复整个动作。AI 的批量编辑可以组成一个事务；不通过模拟点击属性面板完成。历史记录保存执行来源 `ui | mcp` 便于解释，但两条入口使用相同规则。

将视图查询/选择、工程变更、文件副作用和长任务明确分类。选择、镜头导航和播放位置通常不进入工程撤销；改零件尺寸、孔槽、连接和步骤必须进入。导出不能假装可用“撤销”删除已写出的文件。

### 5.2 并发、冲突与长任务

- 修改串行执行；使用 `expectedRevision` 拒绝过期编辑，并返回可重新读取的对象 ID。
- 修改前验证锁定、目标存在和当前工程；读操作尽量不锁住用户操作。
- 不靠几十个布尔 `busy` 标志拼接维护状态，采用明确事务状态和作业管理器。
- 网格生成、工程导入、教程/图像导出采用 `jobId`，提供进度、查询、取消和错误；完成后返回实际路径。
- 响应丢失不自动重放修改。可在新设计中增加 `commandId` 的去重记录和结果查询，避免超时后重复创建。
- 相同命令的 UI 与 MCP 执行结果必须可比较；不能一条入口维护文档，另一条入口只移动 Three 对象。

## 6. MCP 目录与本机桥接建议

参考生成器读取领域 `*-catalog.json`，校验命名、唯一性、非空说明、顶层对象 Schema、`additionalProperties: false` 和 `readOnlyHint`，合并为工具目录并生成 Markdown。`--check` 比对两个生成物是否过期。前端又检查每个声明都有 handler、每个 handler 都有声明；Go 读取同一目录并计算 SHA-256，前端与 MCP 实例目录哈希不一致时拒绝执行。

新项目应沿用“一个声明来源、多处消费”的原则。建议按下面能力矩阵拆领域，生成工具索引、客户端注册与能力查询；输出 Schema、单位、读写属性、撤销语义、文件副作用、是否异步也进入声明。技术验证应证明声明/handler 一一对应。不要照搬参考项目手写的部分 JSON Schema 校验器，以免以后加入新关键字时前后端校验不一致；使用同一契约的受支持校验器并验证边界用例。

本机桥接可沿用薄宿主架构：Windows 容器负责窗口、文件选择、资源流和 MCP；前端负责文档与渲染。选择 Go/WebView2 或其他容器应以新目录中的最小验证结果为准，不在参考目录里试装依赖。参考实现中的具体应用名、固定端口、数据目录和文件格式不应复用。

可直接采用的运行规则：仅监听 `127.0.0.1`；每次实例令牌与会话 ID；校验 Host/Origin；工具白名单；文件桥接按资源 ID 提供数据；不暴露任意脚本执行；目录哈希或协议版本握手；断线保留工程、显式恢复连接；导出使用临时文件后完成落盘，默认不覆盖。

## 7. MCP 完整能力覆盖矩阵（规划）

以下是新编辑器需要覆盖的产品范围，工具名只是建议契约，不代表现有实现。所有工程写入能力均应具有对应的手工操作入口和相同撤销语义；查询/诊断/批处理可提供额外 AI 入口。

| 领域 | 手工界面 | 建议 MCP 命令族 | 核心约束 / 验收 |
| --- | --- | --- | --- |
| 连接与能力 | 底栏连接状态、操作进度 | `get_state`, `get_capabilities`, `get_job`, `cancel_job` | 版本、能力状态、分页、未启动/离线/忙碌区分 |
| 工程 | 新建、打开、保存、另存为、恢复 | `list_projects`, `create_project`, `open_project`, `save_project`, `close_project`, `validate_project` | 格式版本、稳定 ID、单位、资源完整性；保存后重开一致 |
| 场景与选择 | 树、分组、显隐、锁定、选择、变换 | `query_entities`, `set_selection`, `set_visibility`, `set_locked`, `transform_entities`, `reparent_entities` | 保持世界/局部姿态策略明确，父子循环拒绝 |
| 卡纸零件 | 矩形/轮廓零件、尺寸、厚度、复制、阵列、删除 | `query_parts`, `create_part`, `update_part`, `duplicate_parts`, `array_parts`, `delete_parts` | 参数合法、厚度正值、定义/实例区分、材料与连接引用完整 |
| 轮廓与折痕 | 二维点线弧、轮廓编辑、折线、倒角 | `get_profile`, `edit_profile`, `set_fold_lines`, `validate_profile` | 闭合、自交、方向、最短边、曲线容差和版本一致 |
| 孔槽特征 | 圆孔、长圆孔、矩形槽、插口、重复特征 | `query_features`, `create_hole`, `create_slot`, `update_features`, `delete_features`, `pattern_features` | 内外轮廓布尔可靠；越边/重叠/窄边诊断；不破坏参数来源 |
| 连接与装配 | 选锚点、吸附、插接、铰接、粘接、断开 | `query_connections`, `create_connection`, `update_connection`, `solve_connections`, `delete_connections`, `check_fit` | 槽宽与纸厚/间隙匹配、连接方向、约束循环、干涉；求解失败原子回滚 |
| 模块与资源库 | 创建模块、拖入实例、参数替换、更新引用 | `query_modules`, `create_module`, `instantiate_module`, `update_module`, `detach_instance`, `export_module` | 定义与实例、版本、循环引用、参数覆盖、实例更新可预览 |
| 材质与贴图 | 纸材、色彩、正反面图案、切边、UV | `query_materials`, `create_material`, `assign_material`, `import_texture`, `set_surface_texture`, `set_uv`, `remove_texture` | 正/反/边独立，纹理不丢失，本机文件流，资源去重，导出携带使用资源 |
| 尺寸与制造检查 | 尺寸标注、测量、容差、厚度/孔槽检查 | `measure`, `create_dimension`, `set_tolerance`, `check_manufacturability`, `check_collisions` | 毫米与角度明示；诊断包含零件/特征 ID 和位置；不宣称物理验证精度 |
| 步骤与装配动画 | 步骤添加/排序、零件动作、折叠/插入、关键帧 | `query_steps`, `create_step`, `update_step`, `reorder_steps`, `set_step_actions`, `set_keyframes`, `sample_animation`, `playback` | 步骤依赖、零件来源状态、时间边界、预览不覆盖设计姿态、可逆重采样 |
| 相机与演示 | 镜头、聚焦、标注、高亮、爆炸视图 | `query_cameras`, `set_camera`, `fit_view`, `set_callout`, `set_highlights`, `create_exploded_view` | 不混淆展示位置和装配基准位置；镜头与教程稳定关联 |
| 教程 | 章节、步骤说明、零件清单、标注与缩略图 | `get_tutorial`, `create_chapter`, `edit_tutorial_step`, `set_annotations`, `generate_tutorial_assets`, `export_tutorial` | 文本可手工修订；引用有效；所见步骤与导出截图一致；可输出本地教程 |
| 工程与交付导出 | 工程包、SVG/轮廓、BOM、图片、动画、教程 | `export_project`, `export_profiles`, `export_bom`, `export_image`, `export_animation`, `export_tutorial` | 实际路径、格式/单位、作业取消、默认不覆盖；可重开工程与平面比例验证 |
| 历史与批量 | 撤销/重做、批量编辑、命令记录 | `undo`, `redo`, `commit_edits`, `get_command_result` | 一次事务一次撤销、整体预检、失败不留部分写入、来源和冲突可解释 |

建议工具统一采用独立前缀，例如 `kap_`。不继承参考项目 `editor_*` 工具名，也不以 230 个工具为数量指标。提供能力状态 `implemented / experimental / unavailable`；未实现能力不注册成可成功调用的空接口。

## 8. 不能直接照搬的部分

1. **FBX 与动画主导的数据格式**：卡纸需要二维加工轮廓、厚度、连接和制造标注；不能把这些只挂在 Mesh 的临时 `userData` 上。
2. **可变全局 `api` 与加载顺序**：会让工具调用、面板和状态互相依赖；新项目采用显式服务装配，业务模块不靠副作用注册到全局对象。
3. **累计样式补丁**：提取最终 token 与组件规则，不能把旧蓝色皮肤和整段覆盖链原样带入。
4. **角色蒙皮、物理模拟、路径追踪等整套功能**：并非卡纸产品编辑器的首轮技术门槛。连接约束/折叠动画不能等同于通用刚体模拟。
5. **网格缩放作为尺寸编辑**：改卡纸尺寸需要重算孔槽位置、厚度与连接，不可仅调用 `mesh.scale`。
6. **把视觉碰撞当制造结论**：渲染网格、纸材压缩量、加工公差和真实折叠都有差异；检查结果要说明计算对象与容差。
7. **复制 app 标识、端口、存储键与输出路径**：新项目必须独立；参考文档提到的 `EditorUserApp` 发布目录不适用于本项目。
8. **依赖 CDN 作为桌面离线能力**：参考页面需联网获取 Three.js 等依赖；若新编辑器目标是离线使用，应在自己的目录验证本地资源打包。
9. **仅有工具 Schema 就声称 MCP 完成**：每个能力必须连到真实共享命令，执行后能查询、撤销、保存与重开。

## 9. 技术验证通过条件

正式开发前建议用新目录中的最小原型验证这些闭环，不运行参考项目脚本：

| 验证 | 最小场景 | 通过证据 |
| --- | --- | --- |
| 桌面与离线加载 | 独立容器打开本地 Three 场景、调整分栏、关闭重开 | 本机资源可加载；画布尺寸正确；无启动外网依赖 |
| 卡纸几何 | 有厚度零件、穿透圆孔/槽、孔靠近边缘、非法自交轮廓 | 正反面/切边可区分；孔槽真实穿透；非法输入返回定位诊断 |
| 连接 | 两块不同尺寸纸板插接，修改其中厚度 | 约束或兼容检查正确更新；失败不改变原工程 |
| 共享命令 | UI 与 MCP 分别执行同一个创建/改尺寸命令 | 查询后的领域数据一致；均可一次撤销与重做 |
| 桥接恢复 | 执行命令后人为断开结果连接 | 不重复创建；明确报告结果未知/可查询；重连保留工程 |
| 工程回环 | 创建零件/孔槽/连接/贴图/两步骤，保存后重开 | 稳定 ID、几何参数、资源、连接和步骤全部一致 |
| 步骤与教程 | 两步骤装配，采样起止和中间时刻，生成步骤图 | 动画结束不改设计基准；截图对应步骤；教程引用有效 |
| 输出比例 | 导出已知尺寸的二维轮廓和 BOM | 文件单位、尺寸与工程相符；返回真实输出路径 |
| 工具目录 | 生成清单，对比声明和 handler | 无缺声明、无空 handler、无重复名；输入/输出契约可验证 |

## 10. 关键源码依据

- `D:\XListCom\EditorMOX\Ht\editor.html`：两个 CSS 的加载顺序、import map、菜单与布局。
- `D:\XListCom\EditorMOX\Ht\assets\editor.js`：启动适配器与顺序模块导入。
- `D:\XListCom\EditorMOX\Ht\assets\editor-context.js`：共享可变 `api`。
- `D:\XListCom\EditorMOX\Ht\assets\editor.css`：PS 覆盖层、桌面布局和后续控件覆盖。
- `D:\XListCom\EditorMOX\Ht\assets\editor\appearance.css`：最终材质属性皮肤。
- `D:\XListCom\EditorMOX\Ht\assets\editor\dock-layout.js`：拖动范围、CSS 变量、布局持久化。
- `D:\XListCom\EditorMOX\Ht\assets\editor\desktop-bridge.js`：令牌、资源流、串行执行、心跳、输入锁和断线策略。
- `D:\XListCom\EditorMOX\Ht\assets\editor\editor-tools.js`：工具白名单、声明/实现完整性、事务、撤销与结果过滤。
- `D:\XListCom\EditorMOX\Ht\scripts\generate-tool-catalog.mjs`：领域目录合并与 Markdown 索引生成（仅阅读，未执行）。
- `D:\XListCom\EditorMOX\Ht\backApp\internal\localapi\catalog.go`：目录校验、哈希和参数 Schema。
- `D:\XListCom\EditorMOX\Ht\backApp\internal\mcpserver\server.go` 与 `proxy.go`：STDIO 服务注册、客户端发现、禁止重放。
- `D:\XListCom\EditorMOX\Ht\backApp\internal\localapi\host.go`：本机监听与 Host/Origin/令牌校验。
- `D:\XListCom\EditorMOX\Ht\backApp\internal\desktop\window_windows.go`：WebView2 桌面宿主。

