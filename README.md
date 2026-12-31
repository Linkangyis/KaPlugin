<div align="center">

<img src="assets/branding/sizes/icon-128.png" width="80" alt="KaPlugin Editor 图标">

# KaPlugin Editor

**纸板和木板拼装玩具设计工具**

画一片板，试装一套机构，交付一份按板材分好的生产包。

[![Windows CI](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml)
[![Windows x64](https://img.shields.io/github/v/release/Linkangyis/KaPlugin?label=Windows%20x64&color=1676BD)](https://github.com/Linkangyis/KaPlugin/releases/latest)
[![EXT API 1.4](https://img.shields.io/badge/EXT_API-1.4-27896F)](docs/extensions/README.md)
[![278 MCP 工具](https://img.shields.io/badge/MCP-278_tools-287A61)](docs/mcp-tool-index.md)
[![编辑器代码 MIT](https://img.shields.io/badge/editor-MIT-617188)](LICENSING.md)

**[下载 v0.2.3 · Windows x64](https://github.com/Linkangyis/KaPlugin/releases/download/v0.2.3/KaPluginEditor-v0.2.3-windows-x64.zip)**　·　[SHA-256](https://github.com/Linkangyis/KaPlugin/releases/download/v0.2.3/KaPluginEditor-v0.2.3-windows-x64.zip.sha256)　·　[上手教程](docs/getting-started.md)　·　[作品集](https://github.com/Linkangyis/KaPluginGallery)　·　[文档](docs/README.md)　·　[更新记录](CHANGELOG.md)

</div>

[![6∶1 全板件齿轮滑块。左侧是轴系树，右侧是齿轮参数，底部显示输入角度和三根轴的转速](docs/images/editor-v021.png)](docs/images/editor-v021.png)

**试试这套 107 片机构**　打开 **文件 → 样例 → 6:1 齿轮滑块**，在底部选择 **理想运转 → 播放**。转动最左侧的输入轮，观察二级传动如何带动右侧滑块走完 20 mm 行程。理想运转用于看运动关系，打样前还要做受载和装配检查。

## 作品集 · 一殿一塔

[![KaPlugin Gallery · 进入天坛祈年殿和应县木塔的古建拼装模型图册](docs/images/gallery-v022.jpg)](https://github.com/Linkangyis/KaPluginGallery)

同样用 5 mm 厚的椴木夹板，能拼出怎样的屋顶？在[天坛祈年殿](https://github.com/Linkangyis/KaPluginGallery/blob/main/works/qiniandian/README.md)看 180 片弧椽排成三重圆檐，在[应县木塔](https://github.com/Linkangyis/KaPluginGallery/blob/main/works/yingxian/README.md)看八面坡瓦与翘角如何相接。两册都收录了俯视图、局部特写和按工程步骤生成的装配动图。

## v0.2.3 · 从拼装图到成品图

| 工程里的装配说明书 | 独立的高清渲染扩展 |
| --- | --- |
| [![纸构手册的方形封面](docs/images/tutorial-square-v023.png)](docs/extensions/tutorial-templates.md) | [![高清渲染窗口中的废墟街角](docs/images/studio-v023.png)](https://github.com/Linkangyis/KaPluginStudio) |
| **工程 → 装配说明书**。选模板和纸张，确认孔位、步骤、图解后导出 PDF 或 HTML。模板随工程保存，生产包沿用同一版式。[制作说明书](docs/extensions/tutorial-templates.md) | 安装 [KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio) 后，从 **导出 → 高清渲染** 打开窗口。可调整采样、镜头和灯光，逐步预览并保存原图。 |

**开发扩展**　从[官方 Demo 源](https://github.com/Linkangyis/KaPluginExtensionRegistry/tree/main/Demo)安装八个可运行的示例。EXT 1.4 支持[多级菜单](docs/extensions/README.md#在扩展菜单中添加子菜单)、[自定义纸张](docs/extensions/tutorial-templates.md)和[随包原生工具](docs/extensions/native-tools.md)。[查看版本说明](docs/releases/v0.2.3.md)

**AI 分层建模**　从[同一层创建两块板和接头](docs/mcp-workflow.md#同一层创建两块板和接头)开始，再用 `kap_tutorial_templates` 查看版式，`kap_preview_tutorial` 检查任意一页。

## 投影与印刷

**应用内扩展**　EXT 1.4 允许插件直接读取画布、刀模和时间轴。请仅安装可信来源的扩展。[独立插件范例](docs/extensions/README.md)展示了如何注册刀线和印刷输出。

| 从插舌直接得到孔位 | 给印厂一套独立的 CMYK 文件 |
| --- | --- |
| [![五舌投影的三维试装、二维孔位与尺寸明细](docs/images/projection-v021.png)](docs/images/projection-v021.png) | [![CMYK 扩展的 ICC、黑点补偿与纯黑设置](docs/images/cmyk-v021.png)](docs/images/cmyk-v021.png) |
| 在 **零件 → 插舌与开槽** 里选择已有插舌或成对创建。并排查看三维试装与二维刀模，换边、翻面、调整间隙。插舌变化后可预览再更新对应的孔。[查看操作步骤](docs/user-guide.md#插舌与开槽) | 安装可选的 **CMYK 印刷导出** 扩展。原 RGB 文件照常保留，另附双面 CMYK PDF 和逐板 TIFF。内置 FOGRA39L Coated，也能换用印厂 ICC。[查看安装和验收流程](docs/cmyk-export.md) |

[完整版本说明](docs/releases/v0.2.3.md) · [扩展开发指南](docs/extensions/README.md) · [Hook 注册示例](docs/extensions/hooks.md) · [编写印刷扩展](docs/extensions/production.md)

## 第一次做拼装玩具

1. 完整解压便携包，运行 **KaPluginEditor.exe**。支持 Windows 10 / 11 x64，需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。升级时请先保存工程并解压到新目录。
2. 按 **Ctrl+O** 打开包内的 [双板材小屋](docs/mixed-stock-house.kaproj)。底板和屋顶用激光切割，四面墙用模切。选中一个零件，在 **并排** 视图核对三维位置与二维轮廓。
3. 在 **生产 → 检查** 核对连接、干涉、装配和稳定性。确认板材、工艺与拼板后，导出生产包。
4. 解压 ZIP，先看 `stock-index.csv`。按板材目录把正反面印刷稿、刀线和物料清单交给对应工序。按 100% 尺寸试切，检查套准、刀缝和插拔松紧。

[跟做一次完整导出](docs/getting-started.md) · [生产前检查](docs/production-preflight.md) · [读懂生产包](docs/production-exports.md) · [机构打样](docs/gear-prototype-calibration.md)

## 从板件到装配说明书

[![废墟街角的八个装配模块、印刷贴图和步骤时间轴](docs/images/assembly-v021.png)](docs/images/assembly-v021.png)

**废墟街角** 样例展示了如何把 31 片板分成 8 个模块。给墙面、楼板与屋顶设置装入方向和步骤说明，拖动时间轴复看顺序，再导出带零件编号的图解。样例用于演示编辑流程，生产请以当前工程的检查与实物打样为准。

| 做什么 | 可用工具 | 了解更多 |
| --- | --- | --- |
| 设计板件 | 毫米轮廓、孔槽、插舌、投影关联、分组与连接 | [操作指南](docs/user-guide.md) |
| 制作表面 | 正反面独立叠图、平铺材质、法线预览与明暗烘焙 | [材质库](docs/real-materials.md) · [法线](docs/normal-maps.md) |
| 设计机构 | 齿轮组、齿条、行星、凸轮、四杆、传动关系图 | [机构指南](docs/gear-mechanism-design.md) |
| 准备生产 | 按板材拼板、PDF 与 TIFF、SVG / DXF / AI 刀线、BOM 和校准条 | [多板材](docs/multiple-stocks.md) · [生产流程](docs/production-workflow.md) |
| 展示产品 | 装配说明书、PNG / JPEG / WebP、GLB 与 MP4 | [图片](docs/image-export.md) · [视频](docs/video-export.md) |

## 按需安装扩展

按 **Ctrl+Shift+X → 浏览 → 刷新** 打开[官方目录](https://github.com/Linkangyis/KaPluginExtensionRegistry)。检查发布者、签名与权限后安装，也可以下载 `.kaext` 从文件安装。以下扩展均独立发布。

| 扩展 | 安装后新增 | 源码与许可 |
| --- | --- | --- |
| [KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio) | 导出菜单、实时进度、高清图片和 4 个 MCP 工具 | [MIT · 工具链另附声明](https://github.com/Linkangyis/KaPluginStudio/blob/main/LICENSE) |
| [CMYK 印刷导出](docs/cmyk-export.md) | 本机 ICC 分色，保留 RGB 并追加 CMYK 稿 | [MIT · 内置配置另有条款](https://github.com/Linkangyis/KaPluginCMYK) |
| [CorelDRAW Exporter](docs/cdr-export.md) | 由切割路径生成兼容 CDRX 的 `CUT.cdr` | [AGPL-3.0-or-later](https://github.com/Linkangyis/KaPluginCorelDRAW) |

## 自动化与开发

- **连接 AI**　先启动编辑器，给 MCP 客户端配置 `KaPluginEditor.exe --mcp`。可查询当前工程、分阶段创建模块、获取预览、检查生产条件和查询长任务进度。[配置示例](docs/mcp.md) · [分阶段建模](docs/mcp-workflow.md) · [工具目录](docs/mcp-tool-index.md)
- **开发扩展**　EXT API 1.4 提供 23 类贡献点、39 个挂载位置与 107 个事件。可从随包的 `examples/packages/` 入手，在画布、刀模、时间轴和导出流程接入自己的工具。[SDK](sdk/README.md) · [API 清单](docs/extensions/api.md) · [开发指南](docs/extensions/README.md)
- **运行源码**　前端使用 TypeScript、Three.js 和 Vite，Windows 主机使用 Go 与 WebView2。用 Node.js 24 在仓库根目录运行以下命令。

```powershell
npm ci
npm run dev
```

提交前运行 `npm run lint`、`npm run format:check` 和 `npm run test:ci`。另见[构建与发布](docs/development.md)和[界面组件](docs/ui-components.md)。[提交问题](https://github.com/Linkangyis/KaPlugin/issues/new/choose)时请附底栏版本和最短复现步骤。

## 许可

编辑器、SDK、CLI、示例和文档的自有内容使用 [MIT](LICENSE)。独立扩展、印刷配置、第三方库、WebView2 和材质按各自条款分发。[完整许可与历史版本说明](LICENSING.md)
