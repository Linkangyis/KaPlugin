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
| `src/editor`、`src/render` | 工作区、Three.js 视口与交互 |
| `src/mechanics`、`src/physics` | 机构、运动范围、接触和重力 |
| `src/manufacturing`、`src/io` | 拼板、生产预检、刀线和资料输出 |
| `backApp` | Windows 桌面窗口、文件操作、本地服务与 MCP 代理 |
| `test`、`scripts` | 回归测试、目录生成与打包 |

## 生成 Windows 包

从 Git 检出目录运行。若 PATH 中有多个编译器，显式设置 `KAP_MINGW_BIN`，例如 `C:\msys64\ucrt64\bin`。

```powershell
npm run catalog
npm run test:ci
npm run build
npm run package:windows
```

`catalog` 同步 `public/tool-catalog.json` 和 `docs/mcp-tool-index.md`。提交工具变更时一起提交这两个文件。`test:ci` 覆盖核心命令、刀线、装配、预检、运动和浏览器集成。更广泛的本地测试可运行 `npm test`，部分用例需要额外的渲染工具和本机样件。

打包脚本会运行 Go 测试、生成图标资源、构建 Windows 主机、核验 Loader、测试 MCP 通信并核对程序与资源摘要。便携应用在 `tmp/portable/KaPluginEditor`，ZIP 与 SHA-256 文件在 `tmp/artifacts`。再次构建前移走上次的这两个输出目录。直接从 Release 附带源码构建时请先初始化本地 Git 仓库并提交源码，以生成构建标识。

## 自动化

- 向 `main`、`release/**` 推送，或提交拉取请求，触发 Windows CI。手动运行也可下载测试包。
- 推送 `v主版本.次版本.修订号` 标签时，发布流程重新构建该标签。发布任务只在通过所有构建步骤后获取写权限，复核 SHA-256 和 ZIP 完整性，再发布正式 Release。
- 发布前同步 `package.json`、`package-lock.json`、`src/build-info.ts` 与 `backApp/internal/localapi/types.go` 的版本。补充 `CHANGELOG.md` 和 `docs/releases/vX.Y.Z.md`。验证待发布提交，再创建并推送对应标签。版本不一致会中止打包。
- 失败时先打开 Actions 查看失败步骤。已有正式版本的修正用新版本号，避免替换已下载的同名包。
