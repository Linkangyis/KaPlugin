<div align="center">

<img src="assets/branding/sizes/icon-128.png" alt="KaPlugin Editor" width="72">

# KaPlugin Editor

**纸板与木板拼装玩具设计工具 · Windows x64 · v0.2.0**

用同一套板件画刀模、试装齿轮、检查连接，再按板材输出印刷稿、切割路径和装配说明书。通过扩展增加工具、生产检查和导出格式。

[![Windows CI](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml)
[![下载 Windows 版](https://img.shields.io/github/v/release/Linkangyis/KaPlugin?label=Windows%20x64&color=1676BD)](https://github.com/Linkangyis/KaPlugin/releases/latest)
[![MCP](https://img.shields.io/badge/MCP-272%2B%20tools-287A61)](docs/mcp.md)
[![编辑器自有代码 MIT](https://img.shields.io/badge/editor%20source-MIT-617188)](LICENSING.md)

[下载 Windows 便携版](https://github.com/Linkangyis/KaPlugin/releases/latest)　·　[跟做第一套玩具](docs/getting-started.md)　·　[文档目录](docs/README.md)　·　[更新记录](CHANGELOG.md)　·　[许可范围](LICENSING.md)

</div>

**本机开发版 v0.2.1**　新增[插舌与开槽](docs/user-guide.md#插舌与开槽)与 [EXT 1.1 几何接口](docs/extensions/projection.md)。在 **文件 → 样例 → 五舌插接 · 投影开孔** 中可直接体验。下方 v0.2.0 下载链接指向上一个公开版本。

![6:1 齿轮滑块，左侧为轴系树，中间为三维装配，右侧为齿轮参数，底部为理想运转时间轴](docs/images/editor.png)

**打开图中的机构**　选 **文件 → 样例 → 6:1 齿轮滑块**，在底部选择 **理想运转 → 播放**。这套机构用 107 片板件搭出机架、齿轮、叠片轴和连杆。拖动最左边的输入轮，可以观察右侧滑块的 20 mm 行程。

## 下载与上手

**[下载 v0.2.0 · Windows x64](https://github.com/Linkangyis/KaPlugin/releases/download/v0.2.0/KaPluginEditor-v0.2.0-windows-x64.zip)**　[SHA-256](https://github.com/Linkangyis/KaPlugin/releases/download/v0.2.0/KaPluginEditor-v0.2.0-windows-x64.zip.sha256) · [版本说明](docs/releases/v0.2.0.md) · [安装与升级](docs/getting-started.md#安装与升级)

> **从 0.1.x 升级**　基础版保留 SVG、DXF 和 AI 刀线。需要 `CUT.cdr` 的用户，请单独安装 [CorelDRAW Exporter](docs/cdr-export.md)。扩展启用后，单板和整套生产包都可以输出兼容 CDRX 的刀线。

1. 完整解压 ZIP，运行 **KaPluginEditor.exe**。Windows 10 / 11 x64 需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。升级前请保存工程，将新版解压到新目录。
2. 按 **Ctrl+O** 打开随包提供的 `docs/mixed-stock-house.kaproj`，按 **Ctrl+Shift+S** 另存一份。在底部播放装配步骤，切到 **二维刀模** 查看墙板的门窗开孔。
3. 选 **生产 → 自动拼板**，再运行 **生产 → 检查 → 生产前完整检查**。通过后选 **导出 → 整套生产包…**，在保存窗口指定 ZIP 路径。

<table>
<tr><td width="42%"><img src="docs/images/house.png" alt="小屋的 P01 至 P06 与说明书编号一致"></td>
<td>

**[双板材小屋工程](docs/mixed-stock-house.kaproj)**

按底座、四面墙、屋顶三个步骤装好六片板件。两种板材都厚 2 mm。P02 至 P05 采用模切，P01 和 P06 采用激光切割。打开生产包里的 `stock-index.csv`，就能分别找到两组印刷页和刀线。

[跟做一次完整导出 →](docs/getting-started.md)

</td></tr>
</table>

## v0.2.0 新增功能

| 扩展中心 · Ctrl+Shift+X | 全局配置 · Ctrl+, |
| --- | --- |
| [![扩展中心与已安装的示例](docs/images/extensions.png)](docs/extensions/README.md) | [![应用配置与用户偏好](docs/images/settings.png)](docs/user-guide.md#全局设置) |
| 从本机文件或[公开目录](https://github.com/Linkangyis/KaPluginExtensionRegistry)安装扩展，核对签名、权限和版本，按需禁用或回退。图中扩展需自行安装。 | 搜索名称、说明或设置 ID，分别修改用户偏好和当前工程。可按板材修改参数，也可导出本地 JSON 备份。 |

第一次使用扩展可从便携包的 `examples/packages/` 安装 `examples.board.kaext`，选 **零件 → 参数化底板** 生成第一块板。按 **Ctrl+Shift+P** 查找命令。

[扩展开发入门](docs/extensions/README.md) · [Hook 与菜单](docs/extensions/hooks.md) · [API 参考](docs/extensions/api.md) · [权限与发布](docs/extensions/distribution.md) · [生产和 MCP](docs/extensions/production.md)

## 从设计到打样

| [齿轮设计](docs/getting-started.md#试试齿轮传动) | [生产前检查](docs/production-preflight.md) |
| --- | --- |
| [![参数齿轮的二维刀模与三维预览](docs/images/gear.png)](docs/images/gear.png) | [![六片小屋的生产前完整检查报告](docs/images/preflight.png)](docs/images/preflight.png) |
| 改变齿数、模数和轴孔，核对刀模与板厚。 | 检查穿模、装入路径、胶接条件与重力位移。 |

### 功能与文档

| 工作 | 编辑器能做什么 | 参考 |
| --- | --- | --- |
| 画板件 | 毫米轮廓、贯穿孔、插舌和卡槽，二维与三维共用几何 | [操作指南](docs/user-guide.md) |
| 试装 | 记录胶接和插接关系，检查干涉、装入顺序、悬空与掉落 | [生产前检查](docs/production-preflight.md) |
| 做表面 | 正反面分别叠图，材质可平铺，法线可预览或烘焙明暗 | [材质库](docs/real-materials.md) · [法线](docs/normal-maps.md) |
| 做运动 | 齿轮组、齿条、内齿、行星、凸轮、四杆，轴系树和传动关系图 | [机构与打样](docs/gear-prototype-calibration.md) |
| 交付工厂 | 按板材拼板，输出正反 PDF/TIFF、SVG/DXF/AI、可选的兼容 CDR、BOM 和校准条 | [多板材](docs/multiple-stocks.md) · [CDR](docs/cdr-export.md) |
| 说明与展示 | 装配教程、PNG/JPEG/WebP、GLB、MP4 | [图片](docs/image-export.md) · [视频](docs/video-export.md) |

**制作前请核对**　激光刀线已补偿刀缝。按实际大小打印首板，检查尺寸、套准和试插间隙。机构受载默认正反每向各 1 秒，可在生产参数中切换到完整输入周期。实物强度和耐久需要另行打样。

## 让 AI 协助建模

先打开桌面编辑器，再把解压目录中的 `KaPluginEditor.exe` 以 `--mcp` 参数接入客户端。AI 可以读取工程版本、逐层创建模块、获取预览和检查报告，最后按指定路径保存。长任务有进度和取消接口。

[配置与第一条指令](docs/mcp.md) · [分阶段建模实例](docs/mcp-workflow.md) · [工具目录](docs/mcp-tool-index.md)

## 参与开发

前端使用 TypeScript、Three.js 和 Vite，Windows 主机使用 Go 与 WebView2。安装 Node.js 24 后可先运行浏览器开发版。

```powershell
npm ci
npm run dev
```

在 Windows 上运行 `npm run test:ci` 执行发布回归。桌面构建、依赖、版本规则和自动发布流程见[开发与发布指南](docs/development.md)。[提交问题](https://github.com/Linkangyis/KaPlugin/issues/new/choose)时请附上底栏版本和最短复现步骤。

## 许可证

编辑器、SDK、CLI、示例和文档的自有代码与内容使用 [MIT](LICENSE)。[独立 CDR 扩展](https://github.com/Linkangyis/KaPluginCorelDRAW)及其 ccx-writer-ts 转换器保留 [AGPL-3.0-or-later](https://github.com/Linkangyis/KaPluginCorelDRAW/blob/v1.0.0/LICENSE)，单独下载并提供对应源码。第三方依赖、WebView2 和材质各有许可。详见[许可范围与旧版说明](LICENSING.md)。
