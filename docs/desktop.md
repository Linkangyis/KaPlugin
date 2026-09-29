# 本机客户端与 MCP

正式客户端源码位于 `backApp/`，沿用参考程序的 Go/WebView2、localapi 串行队列、MCP 代理和 filestore 分层。参考 `D:\XListCom\EditorMOX\Ht` 始终只读；窗口、保存对话框、锁和关闭保护模块复制到新工程后适配，无操作指向参考数据目录。

## 构建与运行

```powershell
cd D:\XListCom\KaPluginEditor\backApp
.\build.ps1
```

用户指定的最终发布目录是 `D:\XListCom\KaPluginUserApp`。脚本默认在该目录构建 `KaPluginEditor.exe`，复制固定版本微软签名的 `WebView2Loader.dll`，生成 Go/运行依赖许可证、运行清单和指向该目录的 `mcp-config.example.json`。不构建或覆盖 `static/`；该目录由前端构建产生，必须含 `index.html`、打包资源和 `tool-catalog.json`。联调可运行 `.\build.ps1 -Destination D:\XListCom\KaPluginEditor\release` 使用内部暂存目录。两种目标均不会写入 EditorMOX 或 EditorUserApp。

工具链为 Go 1.26.1、MinGW-w64 GCC/G++ 11.2.0，CGO 启用；版本均已在本机验证。Loader 固定为 x64 `1.0.4191.47`，目标电脑仍需安装 WebView2 Runtime。程序数据默认 `%LOCALAPPDATA%\KaPluginEditor`，包含 `session.json`、独占锁、独立 `profile/` 与默认 `exports/`。

启动参数：

| 参数 | 行为 |
|---|---|
| 无参数 | 启动独立 WebView2 客户端；已有同数据目录窗口时聚焦 |
| `--mcp` | STDIO MCP 代理，仅连接已运行客户端，绝不启动窗口 |
| `--serve` | 调试本机 HTTP 服务，不启动窗口 |
| `--static-dir <目录>` | 指定静态资源根目录 |
| `--data-dir <目录>` | 指定独立本机数据目录，拒绝参考目录 |
| `--debug` | 启用 WebView 开发者工具 |
| `--version` | 输出应用版本并退出 |

`--mcp` 和 `--serve` 互斥。MCP 模式在任何数据目录创建、锁定、HTTP 主机或 WebView 创建之前分派；没有客户端时工具返回 `EDITOR_NOT_STARTED`，主机存在但页面未连接时返回 `EDITOR_OFFLINE`。初始化和列工具都可在客户端未启动时完成。日志仅写 stderr。

## 前端 HTTP 连接

窗口导航 `/index.html?host=1`。静态页面从同源加载 `/__kap/bootstrap.js`，得到：

```js
window.__KAP_HOST__ = {
  protocolVersion: 1, appName: 'KaPluginEditor', appVersion: '0.1.0',
  instanceId, baseUrl, token, pid, mode, catalogHash, exportDir
};
```

静态文件和 bootstrap 不要求 Bearer；bootstrap 要求同源 Origin 或 Referer。以下接口全部使用 `Authorization: Bearer <token>`，不开放 CORS，校验实际 loopback 连接、Host、Origin、Referer 和 Sec-Fetch-Site。静态文件通过 `os.Root` 读取，拒绝隐藏文件、目录列表和目录逃逸。

| 请求 | 参数 | 响应 |
|---|---|---|
| `GET /__kap/status` | 无 | `{instanceId,appName,appVersion,protocolVersion,frontendConnected,busy,blocked,queued,activeTool,catalogHash}` |
| `POST /__kap/connect` | `{sessionId}` | `{ok:true,sessionId,instanceId}` |
| `POST /__kap/heartbeat` | `{sessionId}` | `{ok:true,sessionId,instanceId}` |
| `GET /__kap/poll?sessionId=...` | 最长 20 秒长轮询 | `{command:{id,name,arguments}}` 或 `{command:null}` |
| `POST /__kap/result` | `{sessionId,id,result?,error?}` | `{ok:true}` |
| `POST /__kap/call` | `{name,arguments}` | `{result? ,error?:{code,message,details?}}` |
| `POST /__kap/focus` | `{}` | `{ok:true}` |
| `GET /__kap/recovery` | 无 | `{snapshot:null}` 或 `{snapshot:object}`，不存在仍为200 |
| `PUT /__kap/recovery` | `{snapshot:object|null}`，最多128MB | `{ok:true}` |

前端生成 8–128 位字母、数字、下划线或短横线 sessionId，推荐 `crypto.randomUUID()`。先 connect，然后 10 秒一次 heartbeat，并保持单个 poll。只有一个当前页面会话；新的 sessionId 替代旧连接并让旧请求以 `EDITOR_OFFLINE` 结束，任何已发出的命令不重放。同会话不要重复并行 poll。

命令最长 5 分钟，队列最多 128 项。超时前未派发的请求移除；已经派发的请求保留占位，直到页面回执或会话失效，避免后续命令越过仍在执行的变更。超时错误 details 含 `{sent,replayed:false}`。45 秒没有心跳则会话失效。JSON 请求/响应上限 16MB；大型资源使用文件通道。

自动恢复单独使用128MB上限，在独立 dataDir 的 `recovery.json` 中保存工作区与文件路径映射。写入前完整验证JSON，使用 `os.Root` 内同目录临时文件、Sync和Rename提交，坏请求不覆盖旧记录。浏览器启动时从认证恢复接口读取，避免随机HTTP端口改变 origin 后无法读取旧 localStorage。接口不暴露存储文件路径，不增添MCP工具。

## 文件通道

- `POST /__kap/files/import`，JSON `{path}`，响应 `{ticket,url,name,mime,size}`。传入显式本机绝对路径；票据 15 分钟有效，最多 128 个，保持原文件句柄。`GET url` 需要 Bearer，返回原始二进制；前端 fetch 后转 Blob URL 使用。
- `POST /__kap/files/export?filename=...&outputPath=...&overwrite=false`，请求体为原始二进制，响应 `{path,size}`。filename 必填。省略 outputPath 时在 exports 目录生成带时间和随机后缀的唯一文件名。显式路径已存在默认返回 `OUTPUT_EXISTS`，只有 overwrite=true 才替换。
- 支持 JSON、ZIP、KAPROJ、SVG、DXF、PNG、JPEG、WebP、GLB、CSV、HTML、PDF，单文件最多 256MB。拒绝 UNC、设备路径、备用数据流、设备名、不合规文件名和非普通文件。输出校验解析目录链接，禁止写入参考 Ht 或静态资源根目录。
- 导出先写同目录临时文件、同步并关闭，再执行同目录原子替换；失败清理临时文件。显式输出文件夹须已存在，不静默覆盖现有文件。

文件错误通过 `{error:{code,message}}` 返回，HTTP 为 400/401/403/404；领域工具错误使用工具调用响应的 error，并映射为 MCP `isError:true`，不能仅检查 HTTP 200。

## 原生窗口与保存

前端可调用：

- `kapHostWindowCommand('ready')` 启用应用内标题栏，并返回 `{maximized,minimized}`；支持 `minimize/maximize/restore/close/drag/resize-top/menu`。状态事件 `kap-host-window-state` 的 detail 为上述对象。
- 关闭窗口触发 `kap-host-close-request`。前端收到后调用 `kapHostCloseHandled()`，完成保存或确认放弃后才调用 `kapHostCloseApproved()`。用户取消时不调用 Approved。3 秒未响应时原生弹出默认“否”的备用警告，保护未保存修改。
- 当前前端关闭确认使用独立可拖动的 `.save-confirmation` 浮窗，直接提供“保存全部并退出 / 不保存文件并退出 / 继续编辑”三个按钮，不再用下拉框选择后点确定。正文12px/1.6、标题13px/600。保存过程中按钮禁用；失败或原生保存对话框取消时保留窗口和工作。此确认窗独立于普通属性表单，不会被表单内容替换。
- `kapHostChooseSave(filename,requestId)` 打开系统保存对话框，结果通过 `kap-host-save-result` 回报 `{id,path,error?}`。取消时 path 为空。选择路径不写文件，实际内容通过文件导出接口写入；已存在路径的覆盖须在导出参数中明确说明。

## MCP 工具目录和配置

官方 `github.com/modelcontextprotocol/go-sdk v1.7.0` 提供 STDIO 协议。`static/tool-catalog.json` 为工具对象数组（也接受 `{tools:[...]}`）；工具名称只能为 `kap_` 前缀。输入 Schema 用 `github.com/google/jsonschema-go` 解析验证，前端执行同一领域命令。二进制与截图不会自动塞进 MCP 返回内容。

明确调用 `kap_preview_image` 或 `kap_preview_texture` 时，代理校验前端 `_mcpImage` 的 PNG 数据并转换为官方 SDK `ImageContent`，从文本和 structuredContent 删除大段图像载荷；普通查询不主动返回图片，非白名单工具意外返回此载荷会被拒绝。前端 Ajv 在本机编译 Schema，因此静态页面 CSP 允许其所需的 `unsafe-eval`，同时仍限制同源脚本来源、连接和禁止嵌入页面。

发布目录中的配置样例仅作为可审查文件，不会修改用户全局配置：

```json
{"mcpServers":{"kaplugin_editor":{"command":"D:\\XListCom\\KaPluginUserApp\\KaPluginEditor.exe","args":["--mcp"]}}}
```

## 验证

`go test ./...` 覆盖真实 HTTP 认证与同源限制、JSON Schema、文件导入流/导出/不覆盖、参考目录与设备路径、单队列超时占位不重放、重连与心跳失效、发现文件验证，以及子进程 STDIO 的 initialize/tools/list/tools/call。MCP 离线测试确认不会创建客户端数据目录。`proof/native/` 的实际隐藏 WebGL2 验证是工具链证据，正式产品交互仍通过集成验收检查。

2026-09-29 的正式实现验证：`go test ./...` 与 `go test -race ./internal/localapi ./internal/mcpserver` 均通过。`backApp/smoke.ps1` 使用真正的 `release/KaPluginEditor.exe` 完成五项独立检查：初始化/列工具、没有客户端、不连接页面的主机、STDIO→认证HTTP→poll/result→STDIO回执、EOF正常退出。该测试只在 `backApp/test-output/` 写入独立测试数据，结束时停止测试进程并删除临时发现令牌。工具 `kap_native_smoke` 仅存在于 testdata，不进入产品目录。

2026-09-30（本地时间）已对最终 `D:\XListCom\KaPluginUserApp\KaPluginEditor.exe` 做真实可见 WebView2 窗口验收，非 Chrome 替代页面、非 `--serve`，最新11项检查全部通过：本次进程专用CDP连接、启动Loading节点退场、UI新建/修改、world/local坐标和变换控件开关、贴图tab正反面/导入/预览/UV字段、原生最大化/还原、三按钮关闭确认取消、明确不保存工程文件但保留自动恢复退出、跨HTTP端口重启恢复。两次原生进程均正常退出0，浏览器异常与控制台错误为0，没有本次残留窗口或WebView2进程。

重放脚本为 `scripts/native-ui-check.mjs`；记录为 `test/native-ui-report.json`。成功截图位于 `tmp/native-ui/2026-09-29T16-46-16-146Z-230095/`：`01-native-created-product.png`、`01b-native-texture-panel.png`、`02-native-close-confirmation.png`、`03-native-restored-after-restart.png`。第一次HTTP端口56915，重开后56148，项目ID/零件ID/几何/备注一致。测试只对自己的隔离dataDir与子进程启用调试，用户全局设置不变。连接方法依据[Playwright官方 WebView2 文档](https://playwright.dev/docs/webview2)。
