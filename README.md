<div align="center">

<img src="assets/branding/sizes/icon-128.png" alt="KaPlugin Editor" width="72">

# KaPlugin Editor

**纸板与木板拼装玩具设计工具 · Windows x64**

用同一套板件画刀模、试装齿轮、检查连接，再按板材输出印刷稿、切割路径和装配说明书。

[![Windows CI](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml)
[![下载 Windows 版](https://img.shields.io/github/v/release/Linkangyis/KaPlugin?label=Windows%20x64&color=1676BD)](https://github.com/Linkangyis/KaPlugin/releases/latest)
[![MCP](https://img.shields.io/badge/MCP-265%2B%20tools-287A61)](docs/mcp.md)
[![自有代码 MIT](https://img.shields.io/badge/editor%20source-MIT-617188)](LICENSING.md)

[下载 Windows 便携版](https://github.com/Linkangyis/KaPlugin/releases/latest)　·　[跟做第一套玩具](docs/getting-started.md)　·　[文档目录](docs/README.md)　·　[更新记录](CHANGELOG.md)　·　[许可范围](LICENSING.md)

</div>

![6:1 齿轮滑块，左侧为轴系树，中间为三维装配，右侧为齿轮参数，底部为理想运转时间轴](docs/images/editor.png)

**打开图中的机构**　选 **文件 → 样例 → 6:1 齿轮滑块**，在底部选择 **理想运转 → 播放**。这套机构用 107 片板件搭出机架、齿轮、叠片轴和连杆。拖动最左边的输入轮，可以观察右侧滑块的 20 mm 行程。

## 下载与上手

**v0.2.0 本地验收版**　按 Ctrl+Shift+X 打开扩展中心。使用插件增加工作台命令、画布工具、生产检查、格式和 MCP 工具。[开发者指南](docs/extensions/README.md) · [安装 CDR](docs/cdr-export.md)

![扩展中心和插件详情](docs/images/extensions.png)

**[v0.1.2 更新](docs/releases/v0.1.2.md)**　修复 Windows 原生标题栏重复显示的问题。工具窗会留在编辑器上方，退出与删除确认窗的标题栏只保留关闭按钮。

1. 本地 v0.2.0 请使用交付的便携包。公开版从 [Releases](https://github.com/Linkangyis/KaPlugin/releases/latest) 下载 `KaPluginEditor-v0.1.2-windows-x64.zip`，完整解压后运行 **KaPluginEditor.exe**。Windows 10 / 11 x64 需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。[校验文件和升级旧版 →](docs/getting-started.md#安装与升级)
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

KaPlugin Editor 自有代码和文档使用 [MIT](LICENSE)。从 v0.2.0 起，CDR 转换程序由独立扩展提供，保留 AGPL-3.0-or-later。编辑器和扩展分别构建，分别附带许可与对应源码。详情见[许可说明](LICENSING.md)。
