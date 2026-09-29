# 实施边界与共享契约（技术验证阶段设计稿）

## 数据约定

- 所有长度为 mm；接口 rotation 为 XYZ 欧拉角度（度），渲染层负责转弧度。二维点为 `[x,y]`，三维向量为 `[x,y,z]`。
- Part 以自身 XY 平面定义，沿本地 Z 对称挤出 `thickness`；变换为 `position` 和 `rotation`。几何缩放直接作用于点，不用 Object3D scale 偷改板厚。
- Project 包含稳定 id、schemaVersion、name、revision、settings、parts、modules、joints、materials、assets、steps、cameras。每个实体有独立稳定 ID。
- Part：`id,name,code,outline,holes,thickness,position,rotation,moduleId,materialId,visible,locked,notes`。Material：`id,name,type,color,backColor,edgeColor,roughness,textureAssetId,textureScale,textureRotation`。Asset：`id,name,mime,dataUrl`；ZIP 时提取二进制，不在 MCP 响应中大段返回。
- Module：`id,name,color,partIds,notes`。Joint：`id,name,type,partA,partB,anchorA,anchorB,clearance,notes`。Step：`id,name,partIds,direction,distance,duration,notes,cameraId`，顺序等于数组顺序。Camera：`id,name,position,target,projection`。
- Project settings：`defaultThickness,clearance,gridSize,snap,background,units:'mm'`。

## 命令约定

前端暴露 `window.kapEditor` 供受控本机桥与测试使用；核心 `execute(name,args,context?)` 返回 Promise。命令工具统一 `kap_` 前缀。项目写入工具要求 `projectId`，对象操作另需对应对象 ID；`expectedRevision` 可选，用于避免覆盖过期数据。返回 `projectId,revision` 与新建对象 ID。

读写命令声明元数据、description、inputSchema、readOnly。命令注册表为唯一实现目录，自动生成 `public/tool-catalog.json` 和能力文档。每个 schema 禁止未知字段。

批处理 `kap_batch` 一次运行多条领域变更，作为一条历史记录；某条失败则完整回滚。文件 IO 与导出不进入原子批处理。undo/redo revision 必须单调增加；锁定不能被批处理绕过。错误形式 `{code,message,details?}`；典型错误为 INVALID_ARGUMENT、NOT_FOUND、LOCKED、REVISION_CONFLICT、INVALID_GEOMETRY、INVALID_REFERENCE、EDITOR_NOT_STARTED、EDITOR_OFFLINE、TIMEOUT、OUTPUT_EXISTS。

## 前端/桌面桥（将由实现补全）

Go 桌面主机启动时只监听 `127.0.0.1` 随机端口，将会话发现文件写入 `%LOCALAPPDATA%\KaPluginEditor`。独立应用 `KaPluginEditor.exe`，MCP 标识 `kaplugin-editor-local`，配置名 `kaplugin_editor`。`--mcp` 仅读取发现信息并连接现有主机，绝不启动窗口。

工具目录由 Go 从 `static/tool-catalog.json` 载入，官方 MCP SDK 负责协议。MCP 请求通过认证 HTTP 串行队列传递给页面；页面调用同一 `execute` 并回执。断线和超时不重放。调用期间 UI 显示“AI 操作中”，编辑器操作与 AI 写入串行。

候选接口：

| HTTP 路径 | 用途 |
|---|---|
| `/__kap/bootstrap.js` | 仅同源页面读取本次主机配置及 token |
| `/__kap/status` | 查询主机、前端连接、忙碌状态 |
| `/__kap/connect`、`heartbeat`、`poll`、`result` | 前端命令会话 |
| `/__kap/call` | MCP 代理提交工具调用 |
| `/__kap/files/import` | 为显式本地文件路径签发资源票据 |
| `/__kap/files/ticket/{id}` | 本机流式读取资源 |
| `/__kap/files/export` | 写入实际文件，默认不覆盖 |

除 bootstrap 外认证使用 Authorization Bearer token；无 CORS，检查 Host/Origin/Sec-Fetch-Site，静态根目录不能逃逸。禁止对参考目录 `D:\XListCom\EditorMOX\Ht` 写入。二进制走本地资源通道，MCP 返回路径、资源 ID 和摘要；预览图只有明确请求才返回内嵌图片。

## 模块分工

- `src/core/`：类型、几何、工程与命令/history/validation；不依赖 DOM。
- `src/editor/`：UI shell、属性编辑、二维刀模交互、三维视口/操作柄、时间轴。
- `src/io/`：ZIP/SVG/图像导入、刀线/BOM/GLB/PNG/教程输出。
- `src/bridge/`：本机连接与资源适配。
- `backApp/cmd/kaplugin/`、`internal/app,desktop,localapi,mcpserver,filestore/`：客户端与桥。
- `test/`：领域、UI 与端到端 MCP；`docs/`：验证与用户开发文档；`release/`：独立可用客户端。

最终签名以技术验证后冻结的 types.ts 与生成工具目录为准。没有实现的能力不列入工具清单。
