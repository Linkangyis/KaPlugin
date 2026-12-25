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
  protocolVersion: 1, appName: 'KaPluginEditor', appVersion: '0.1.1',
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
| `GET /__kap/windows` | 无 | `{windows:[{kind,x,y,width,height}]}`，按窗口类型读取最近布局 |
| `PUT /__kap/windows` | `{kind,x,y,width,height}` | 白名单类型与整数范围校验后更新一项 |
| `GET /__kap/paths` | 无 | 返回覆盖值、实际目录、程序路径、当前工作区位置及版本号 |
| `PUT /__kap/paths` | `{revision, overrides}` | 校验当前配置版本与本地路径，写入成功后返回完整配置 |

前端生成 8–128 位字母、数字、下划线或短横线 sessionId，推荐 `crypto.randomUUID()`。先 connect，然后 10 秒一次 heartbeat，并保持单个 poll。只有一个当前页面会话；新的 sessionId 替代旧连接并让旧请求以 `EDITOR_OFFLINE` 结束，任何已发出的命令不重放。同会话不要重复并行 poll。

普通命令队列和控制队列各最多 128 项。应用内的长任务没有固定计算截止时间，支持显式取消。客户端断开不会自动重放写入命令。空闲会话连续 45 秒没有心跳会失效。大型资源使用文件通道。

### 本机工作区

桌面主机默认在 `dataDir/workspace.sqlite3` 中保存自动恢复快照和独立窗口布局，SQLite 随 EXE 静态编译。恢复请求沿用原有 128 MiB 限制。Go 按 2 MiB 分块，用最多四个 goroutine 并行压缩或解压。每次恢复前检查块顺序、长度、SHA-256 和 JSON。内容未变化时跳过重复写入。所有块和摘要在同一个事务里提交，写入失败仍能读取上一份快照。数据库尚无记录时会导入原有 `recovery.json`，原文件不变。显式清空后不会再次导入。

应用级路径保存在 `dataDir/settings.sqlite3`，与可迁移的工作区分开。通过 `--data-dir` 选择独立环境时，应用内生成的 MCP 配置会带上该参数。启动程序、资源根目录和引导数据库由进程启动参数决定。修改 MCP 可执行文件仅影响应用生成的配置文本。设置不会自动改写 Codex 的配置，也不会执行选中的文件。

变更自动恢复目录会在目标目录新建唯一的 `workspace-*.sqlite3`。本机服务串行复制已提交的恢复快照和窗口布局，提交新配置后切换当前数据库。先前数据库保留，目标文件不覆盖。原磁盘离线时独立使用 `workspace-offline.sqlite3`，主库路径保留到用户主动修改。WebView2 的用户数据目录在创建运行环境之前确定。

浏览器版保留原有 localStorage 方案。桌面版通过同源认证的本机接口读取工作区和布局，独立窗口不直接访问数据库。没有面向前端或 MCP 的任意 SQL 执行接口。

### Windows 标题栏与 WebView2 窗口

主窗口和工具窗口都由桌面主机先创建为隐藏的顶级窗口。使用 `WS_POPUP` 和可缩放边框，创建时移除 `WS_CAPTION`。主窗口通过 `webview.NewWindow` 嵌入 WebView2，安装关闭确认、大小调整和焦点处理后再显示。应用的标题栏独立于工程恢复和 MCP 的连接进度。Windows 自带的文件选择器保留系统外观。参见 [Win32 窗口类型](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features) 和 [窗口样式](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-styles)。

主窗口与工具窗口处理 [WM_NCCALCSIZE](https://learn.microsoft.com/en-us/windows/win32/winmsg/wm-nccalcsize) 的两种参数形式。普通状态下客户区从窗口顶端开始，最大化时按实际边框厚度补偿。布局调整后返回 0，并在首次显示前用 [SWP_FRAMECHANGED](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos) 重新计算边框。Windows 10 上有用户报告顶部非零留白会重新显示原生标题栏，见 [Microsoft Q&A 讨论](https://learn.microsoft.com/en-us/answers/questions/1810465/%28win10%29-the-title-bar-still-appears-even-though-i)。

`backApp/internal/desktop/panel_windows.cc` 在当前 WebView 的环境中接管编辑器创建的 `about:blank#kap-<UUID>` 请求。它用异步 deferral 等待新控制器，主 UI 线程不运行嵌套消息循环。控制器绑定到 Go 管理的顶级 HWND。升级 webview_go 时，需要复核 Win32 后端在 webview_widget 子控件的 GWLP_USERDATA 保存实例和 C API 取得控制器的约定。随源代码提供的 SDK 头文件和许可证来自锁定的 webview_go 版本中的 `libs/mswebview2`。相关 API 见 [Microsoft NewWindowRequested 参数](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2newwindowrequestedeventargs?view=webview2-1.0.3537.50)。

主窗口与子窗口共用边框计算、图标和窗口命令。前端把原有对话框控件移入子窗口，仍由主编辑器处理草稿、命令、撤销和 MCP 会话。每次打开都分配独立标识，窗口命令只能操作当前实例管理的标识。关闭时先处理取消或保存，再释放 WebView 控制器。布局使用虚拟桌面像素坐标和 96 DPI 的客户区尺寸，最大化和最小化不会覆盖正常布局。恢复时会检查可用工作区。浏览器或旧版主机继续使用页内浮窗。

每个 WebView2 弹窗都使用主窗口的 HWND 作为 [所有者窗口](https://learn.microsoft.com/en-us/windows/win32/winmsg/window-features#owned-windows)。Windows 负责维护弹窗与主窗口的层级，窗口不设置全局置顶。提示类弹窗使用 `showFloatingDialog(dialog,'message')`，自绘标题栏只保留关闭按钮，Go 主机在显示前移除最大化、最小化样式并拦截对应系统命令。工具窗口保留完整控件。

## 文件通道

- `POST /__kap/files/import`，JSON `{path}`，响应 `{ticket,url,name,mime,size}`。传入显式本机绝对路径；票据 15 分钟有效，最多 128 个，保持原文件句柄。`GET url` 需要 Bearer，返回原始二进制；前端 fetch 后转 Blob URL 使用。
- `POST /__kap/files/export?filename=...&outputPath=...&overwrite=false`，请求体为原始二进制，响应 `{path,size}`。filename 必填。省略 outputPath 时在对应的分类目录或默认导出目录生成带时间和随机后缀的唯一文件名。显式路径已存在默认返回 `OUTPUT_EXISTS`，只有 overwrite=true 才替换。
- 支持 JSON、ZIP、KAPROJ、SVG、DXF、AI、CDR、TIF、PNG、JPEG、WebP、GLB、CSV、HTML、MP4 和 PDF。导入上限为 256 MiB，流式导出上限为 2 GiB。导出前检查目录链接与文件名，禁止写入参考项目和静态资源目录。
- 导出先写同目录临时文件、同步并关闭，再执行同目录原子替换；失败清理临时文件。显式输出文件夹须已存在，不静默覆盖现有文件。

文件错误通过 `{error:{code,message}}` 返回，HTTP 为 400/401/403/404；领域工具错误使用工具调用响应的 error，并映射为 MCP `isError:true`，不能仅检查 HTTP 200。

## 原生窗口与保存

前端通过以下接口管理桌面窗口。

- `kapHostWindowCommand('ready')` 查询当前状态 `{maximized,minimized}`。窗口命令包括 `minimize/maximize/restore/close/drag/resize-top/menu`。状态变化通过 `kap-host-window-state` 发送。
- 关闭窗口触发 `kap-host-close-request`。前端收到后调用 `kapHostCloseHandled()`，完成保存或确认放弃后才调用 `kapHostCloseApproved()`。用户取消时不调用 Approved。3 秒未响应时原生弹出默认“否”的备用警告，保护未保存修改。
- 当前前端关闭确认使用独立可拖动的 `.save-confirmation` 浮窗，直接提供“保存全部并退出 / 不保存文件并退出 / 继续编辑”三个按钮，不再用下拉框选择后点确定。正文12px/1.6、标题13px/600。保存过程中按钮禁用；失败或原生保存对话框取消时保留窗口和工作。此确认窗独立于普通属性表单，不会被表单内容替换。
- `kapHostChooseSave(filename,requestId)` 打开系统保存对话框，结果通过 `kap-host-save-result` 回报 `{id,path,error?}`。取消时 path 为空。选择路径不写文件，实际内容通过文件导出接口写入；已存在路径的覆盖须在导出参数中明确说明。
- `kapHostChoosePaths(request,id)` 支持选择目录、MCP 启动程序、工程、SVG 或图片。回调事件为 `kap-host-pick-result`。桌面版通过 Windows 文件选择器指定初始目录，文件内容仍经过认证文件通道。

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

当前可运行 `node scripts/native-ui-check.mjs --executable <EXE路径>`。脚本只对隔离测试实例启用 WebView2 调试，报告和截图保存在 `tmp/native-ui/<运行标识>/`。覆盖多窗口标题栏、最小化和重开、关闭取消、创建板件、两个端口之间恢复工作区及窗口布局。连接方法见 [Playwright WebView2 文档](https://playwright.dev/docs/webview2)。

测试期间，`scripts/inspect-window-frame.ps1` 检查隔离测试进程的窗口归属、前后台次序、窗口样式、客户区原点和鼠标命中区域。当其他应用占用系统焦点时，脚本会在不激活主窗口的条件下将其前移，再次核实所有弹窗都在它上方。报告的 `nativeFrames` 会记录加载页、主界面、工具窗口和最大化还原时的结果。检查 `caption` 为 false、普通窗口的 `top` 为 0、`closeHit` 为 1（客户区）。Windows 10 与 Windows 11 的视觉验收应分别执行，网页截图只能显示客户区。
