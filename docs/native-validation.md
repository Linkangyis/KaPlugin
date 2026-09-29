# Go / WebView2 / MCP 技术验证

验证日期：2026-09-29。范围仅为独立技术样机，未开始正式桌面主机和产品接口开发。

## 结论

阶段 0 的本机技术门槛通过：Go + `webview_go` 编译得到 Windows GUI 可执行文件，默认探针成功执行且不创建窗口；新增的明确 `--render-probe` 模式在隐藏原生窗口中完成本地 HTML、JavaScript/Go 双向绑定及 WebGL2 实际绘制读回；使用官方 MCP Go SDK 的独立 STDIO 服务器完成真实 `initialize`、`notifications/initialized`、`tools/list` 和 `tools/call`。还验证了参数错误、纯协议标准输出和关闭输入后的正常退出。

实际渲染验证读取颜色 `[17,85,204,255]` 与目标完全一致，`glError=0`，使用 NVIDIA GeForce RTX 4070 Laptop GPU / ANGLE Direct3D11；640×400 页面完成 JS→Go→JS 往返。程序自动正常退出，检查未发现残留的本次原生进程或独立 profile 对应的 WebView2 子进程。最终产品场景、复杂网格、贴图、截图导出和可见窗口交互仍须正式集成验收。

## 固定依赖与环境

| 项目 | 本次验证值 |
|---|---|
| Go | `go1.26.1 windows/amd64`，`D:\Go\bin\go.exe` |
| C / C++ | MinGW-w64 GCC / G++ `11.2.0`，`D:\CppQt\Tools\mingw1120_64\bin` |
| CGO | `CGO_ENABLED=1`，显式设置 `CC` 和 `CXX` |
| 桌面库 | `github.com/webview/webview_go v0.0.0-20240831120633-6173450d4dd6` |
| MCP | `github.com/modelcontextprotocol/go-sdk v1.7.0` |
| Schema | 间接依赖 `github.com/google/jsonschema-go v0.4.3` |
| 构建类型 | Windows amd64，PE Subsystem `Windows GUI` |

具体依赖锁定在 `proof/native/go.mod` 和 `go.sum`。`go mod verify` 已返回 `all modules verified`。版本选择与只读参考项目一致，能直接使用已验证的本机工具链；这不代表已经完成第三方依赖的长期维护评估。

官方 Go SDK v1.7.0 同时支持最新 `2026-07-28` 与历史协议。本次为明确覆盖初始化握手，客户端显式请求 `2025-11-25`，服务端实际协商同版。最新协议使用的 `server/discover` 不在本次检查范围。依据：[官方 Go SDK v1.7.0 兼容表与 STDIO 示例](https://github.com/modelcontextprotocol/go-sdk/blob/v1.7.0/README.md)。

## 可复现命令

在 `D:\XListCom\KaPluginEditor\proof\native` 运行：

```powershell
.\validate.ps1
.\render-probe.ps1
.\validate.ps1 -SkipBuild
```

`validate.ps1` 设置当前进程的 Go/CGO 环境，完成依赖检查、两次构建、无窗口默认探针和 STDIO 协议验证；退出时恢复环境与工作目录。`render-probe.ps1` 将已验证微软签名的本机官方 Loader 复制到本目录 `bin/`，明确启动隐藏渲染探针并保存结果。最后 `-SkipBuild` 重查默认入口与 MCP，并将渲染结果合并到摘要。

核心构建命令为：

```powershell
$env:CGO_ENABLED = '1'
$env:CC = 'D:\CppQt\Tools\mingw1120_64\bin\gcc.exe'
$env:CXX = 'D:\CppQt\Tools\mingw1120_64\bin\g++.exe'
$env:Path = 'D:\Go\bin;D:\CppQt\Tools\mingw1120_64\bin;' + $env:Path
go build -trimpath -ldflags '-H windowsgui' -o .\bin\native-proof.exe .\cmd\desktop
go build -trimpath -o .\bin\mcp-proof.exe .\cmd\mcp
go run .\cmd\verify
```

`native-proof.exe` 默认只输出 JSON 并退出；`--render-probe` 创建始终隐藏的父 HWND 并嵌入 WebView2；只有手动传入 `--show` 才会进入可见窗口分支，本次未运行该可见分支。MCP 样机另编译为控制台子程序，由验证器以隐藏进程模式启动，通过管道交互。

## 实测证据

完整证据保存在 `proof/native/evidence/`：

| 文件 | 内容 |
|---|---|
| `validation-summary.json` | 环境、构建命令、二进制大小与 SHA-256、本机探针结果 |
| `native-probe.json` | `webviewLinked:true`、`windowCreated:false`、`runtimeRenderingVerified:false` |
| `render-probe.json` | 隐藏窗口、JS/Go 往返、WebGL2 像素、GPU 和 viewport 实测结果 |
| `render-loader.json` | 官方 Loader 来源、微软签名、版本、SHA-256 和渲染探针退出码 |
| `render-probe-stderr.txt` | 渲染探针标准错误，本次为空 |
| `native-build-info.txt` | `go version -m` 输出，确认 WebView 依赖进入真实 EXE |
| `native-pe-imports.txt` | PE GUI 子系统及系统 DLL 导入表 |
| `mcp-transcript.json` | 实际子进程的完整请求/响应、检查项目及空 stderr |

两个构建产物如下；哈希详见摘要文件：

| 产物 | 字节 |
|---|---:|
| `bin/native-proof.exe` | 6,541,280 |
| `bin/mcp-proof.exe` | 9,064,960 |

真实协议检查共六项通过：

1. `initialize` 返回 `protocolVersion:2025-11-25`，发送 initialized 通知后继续会话。
2. `tools/list` 返回唯一工具 `proof_measure_sheet`，包含自动生成的输入/输出 JSON Schema。
3. 输入 `width_mm:210,height_mm:297`，返回 `structuredContent:{area_mm2:62370,proof:true}`，同时有文本内容。
4. 缺少 `height_mm` 时由 Schema 拒绝，返回 `isError:true`。
5. 负尺寸由工具检查拒绝，返回 `isError:true`。
6. 关闭标准输入后进程正常退出 0，标准输出始终为 JSON-RPC，标准错误为空。

验证器直接写读换行分隔的 JSON-RPC，与 SDK 客户端实现独立，因此不是进程内函数自测。曾发现验证器把缺失必填参数误期望为顶层 JSON-RPC error；已修正为 SDK 实测的工具错误结果。正式代理应区分协议失败和 `CallToolResult.IsError`，不能仅靠 HTTP 状态或 JSON-RPC 顶层 error 判断成功。

隐藏渲染探针使用 `CreateWindowExW` 创建不含 `WS_VISIBLE` 的父窗口，随即调用 `SW_HIDE`，并在 WebView 初始化前及 JS 回报后检查 `IsWindowVisible=false`。将该 HWND 传给 `webview.NewWindow`，避免上游库创建并显示顶层窗口。调用者初始化 STA COM，使用独立的 `proof/native/proofprofile/`，本地内嵌 HTML 没有外部网页资源。JS 先等待 Go 绑定返回挑战字符串，再创建 16×16 WebGL2 canvas，清屏、`finish()`、`readPixels()`，将结果交回 Go 后结束消息循环；内部超时 20 秒，启动脚本最多等 45 秒。独立 profile 已排除版本控制，没有复制 MOX 用户数据。

## 正式桌面主机建议

采用 `docs/contracts.md` 的独立应用边界：`KaPluginEditor.exe`，用户数据 `%LOCALAPPDATA%\KaPluginEditor`，MCP 服务名 `kaplugin-editor-local`、工具 `kap_` 前缀。样机的 `proof_*` 工具不会进入产品工具目录。

- 桌面模式负责本机静态页面、窗口生命周期和项目文件；`--mcp` 模式只提供协议适配和连接已运行主机，初始化、枚举工具或主机离线时都不弹窗。
- 前端领域命令注册表是工具 Schema 和执行逻辑的共同来源；Go 载入静态工具目录，统一验证、代理、错误包装。SDK 负责协议与序列化。
- 桥接只监听 `127.0.0.1` 随机端口。实例发现文件包含协议版本、实例 ID、进程、地址及会话令牌；请求认证，限制 Host/Origin，关闭跨域，写操作串行。
- 项目 ID、对象 ID 与 revision 作为显式参数；断线、超时或页面重载后不自动重放写命令。离线和未启动返回稳定错误码。
- 文件读写由主机限制目录和签发短期票据；图像、工程 ZIP、模型等二进制走本地流，MCP 默认只回路径、摘要和资源 ID。禁止任意 shell/JavaScript 执行作为编辑器工具。
- 用原生主线程执行 WebView 窗口操作，跨线程通过 `Dispatch`。正式运行数据、WebView profile、导出目录与参考程序分离。
- 正式发布显式附带已确认来源的 x64 `WebView2Loader.dll`，设定专用 profile，再做实际窗口/JS/三维验收。参考版本的内置加载器不能等同官方 Loader 的环境变量行为。上游说明官方 DLL 不是链接的硬性要求，但使用其高级配置时应固定发行行为：[webview 官方说明](https://github.com/webview/webview/blob/master/README.md)。

## 参考工程只读边界

只读取 `D:\XListCom\EditorMOX\Ht\backApp` 中的依赖及主机/MCP/窗口源码来理解现有架构，没有修改、构建或运行该工程及其中脚本。初始编译验证仅读取 `D:\XListCom\EditorUserApp\WebView2Loader.dll` 元数据；后续授权的隐藏渲染验证检查其有效 Microsoft Corporation 签名，将该 DLL 复制到本工程 `proof/native/bin/` 并加载此副本。源文件保持只读。DLL 为 163,680 字节、版本 `1.0.4191.47`、SHA-256 `c66e4a92fdc7a216118e43b7a5024ea2200e8c43f9310bf20d96a0084f82c5bc`。新增源码、报告、协议记录、profile 和构建产物均在新工程 `proof/native/` 与本文件内。
