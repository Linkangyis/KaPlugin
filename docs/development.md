# 开发与发布

[项目首页](../README.md) · [Windows CI](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml) · [发布流水线](https://github.com/Linkangyis/KaPlugin/actions/workflows/release.yml)

## 本地开发

Windows x64 使用 PowerShell 7、Git、Node.js 24、npm 和 Microsoft Edge。桌面构建另需 Go（见 `backApp/go.mod`）、64 位 MinGW-w64 的 gcc、g++ 和 windres。WebView2 Loader 与分发许可已在 `backApp/vendor-webview2`，运行编辑器仍需 WebView2 Runtime。

```powershell
npm ci
npm run dev
```

打开 `http://127.0.0.1:4183`。浏览器开发版使用本地存储和下载，系统保存窗口、桌面恢复和本机 MCP 通过 Windows 主机验证。

| 目录 | 职责 |
| --- | --- |
| `src/core` | 工程结构、毫米几何、命令与撤销 |
| `src/ui` | [共用弹窗、按钮、表单和交互检查](ui-components.md) |
| `src/editor`、`src/render` | 工作区、Three.js 视口与交互 |
| `src/mechanics`、`src/physics` | 机构、运动范围、接触和重力 |
| `src/manufacturing`、`src/io` | 拼板、生产预检、刀线和资料输出 |
| `backApp` | Windows 桌面窗口、文件操作、本地服务与 MCP 代理 |
| `test`、`scripts` | 回归测试、目录生成与打包 |

## 排版和静态检查

`npm run lint` 使用 ESLint 检查项目脚本、前端、SDK、CLI、示例及测试，要求零警告。可以用 `npm run lint:fix` 自动修复，再检查差异。用 `npm run format` 整理 JS、TS、CSS 和 HTML，`npm run format:check` 只检查。临时目录、构建产物、第三方 SDK 和资源包不参与格式化。不要手改生成的工具目录和扩展参考文档。

Windows 主机的 Go 源码使用 `gofmt`，C++ 源码使用根目录的 `.clang-format`。Python 辅助脚本用 `ruff format --line-length 110`。修改弹窗后，按[组件库指南](ui-components.md)核对交互和新旧版截图。

## 生成 Windows 包

从 Git 检出目录运行。若 PATH 中有多个编译器，显式设置 `KAP_MINGW_BIN`，例如 `C:\msys64\ucrt64\bin`。

```powershell
npm run lint
npm run format:check
npm run catalog
npm run ext:docs
npm run test:ci
npm run build
npm run ext:examples
npm run test:extensions
npm run test:settings
npm run test:projection
npm run test:dialogs
npm run package:windows
```

`catalog` 同步 `public/tool-catalog.json` 和 `docs/mcp-tool-index.md`。提交工具变更时一起提交这两个文件。`test:ci` 覆盖核心命令、刀线、装配、预检、运动和浏览器集成。更广泛的本地测试可运行 `npm test`，部分用例需要额外的渲染工具和本机样件。

打包脚本会运行 Go 测试、生成图标资源、构建 Windows 主机、核验 Loader、测试 MCP 通信并核对程序与资源摘要。便携应用在 `tmp/portable/KaPluginEditor`，ZIP 与 SHA-256 文件在 `tmp/artifacts`。再次构建前移走上次的这两个输出目录。直接从 Release 附带源码构建时请先初始化本地 Git 仓库并提交源码，以生成构建标识。

### 核验桌面版

在仓库根目录依次运行以下命令。它们使用各自的测试数据目录启动构建好的 Windows 程序。运行时可以看见测试窗口。

```powershell
node scripts/native-ui-check.mjs --executable tmp/portable/KaPluginEditor/KaPluginEditor.exe
node scripts/delivery-native-smoke.mjs tmp/portable/KaPluginEditor
```

第一条覆盖启动、原生标题栏、窗口层级、确认按钮和工程恢复。第二条通过 MCP 操作齿轮样例并导出双板材小屋，核对印刷、刀线、教程与文件摘要。检查范围不包含实物打样。

### 许可与对应源码

根目录 LICENSE 适用于自有代码。基础版独立构建，无需任何扩展。构建脚本收集依赖包内的授权文件和 README，并从 `scripts/notices/` 补充 Clipper 与 JSBN 的声明。独立 CDR 扩展的[源码与构建说明](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.0.0)单独维护。内附源码包和便携目录校验基础许可证并排除转换器。旧版授权记录见[许可说明](../LICENSING.md)。

运行 `npm run ext:docs`、`npm run ext:examples`、`npm run build` 和 `npm run test:extensions` 校验 SDK 和示例。独立扩展测试需要设置 KA_CDR_PACKAGE 指向自己核对并信任的本地包，并将 KA_CDR_SHA256 设为独立核对的 64 位十六进制摘要，再用 `node scripts/test-ext-native.mjs --executable tmp/portable/KaPluginEditor/KaPluginEditor.exe` 启动隔离测试。该命令会在测试工作区自动同意包权限，仅供受信任的开发者夹具使用。

## 自动化

- 向 `main`、`release/**` 推送，或提交拉取请求，触发 Windows CI。手动运行也可下载测试包。
- 推送 `v主版本.次版本.修订号` 标签时，发布流程重新构建该标签。发布任务只在通过所有构建步骤后获取写权限，复核 SHA-256 和 ZIP 完整性，再发布正式 Release。
- 发布前同步 `package.json`、`package-lock.json`、`src/build-info.ts` 与 `backApp/internal/localapi/types.go` 的版本。补充 `CHANGELOG.md` 和 `docs/releases/vX.Y.Z.md`。验证待发布提交，再创建并推送对应标签。版本不一致会中止打包。
- 失败时先打开 Actions 查看失败步骤。已有正式版本的修正用新版本号，避免替换已下载的同名包。
