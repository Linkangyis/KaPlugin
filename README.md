<div align="center">

<img src="assets/branding/sizes/icon-128.png" alt="KaPlugin Editor" width="72">

# KaPlugin Editor

**为纸板与木板拼装玩具设计的 Windows 编辑器**

从一张有厚度的板件开始，画出插槽，试装传动机构，再把刀线、印刷稿和装配图解交给制作人员。

[![Windows CI](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Linkangyis/KaPlugin/actions/workflows/ci.yml)
[![Windows x64](https://img.shields.io/badge/Windows-x64-1676BD)](https://github.com/Linkangyis/KaPlugin/releases/latest)
[![MCP](https://img.shields.io/badge/MCP-257%20tools-287A61)](docs/mcp.md)

[下载 Windows 便携版](https://github.com/Linkangyis/KaPlugin/releases/latest)　·　[入门教程](docs/getting-started.md)　·　[文档目录](docs/README.md)　·　[更新记录](CHANGELOG.md)

</div>

![编辑器中的两级齿轮滑块。左侧为轴系树，中间为三维装配，右侧是选中齿轮的参数，底部为运转时间轴](docs/images/editor.png)

*图中是内置的 6:1 齿轮滑块。107 片板件组成机架、齿轮、叠片轴和连杆，滑块行程 20 mm。*

## 第一次打开

**[v0.1.1 更新](docs/releases/v0.1.1.md)**　用 `Ctrl + G` 整理板件，把传动图和检查报告拖到第二块屏幕。按 `Ctrl + ,` 打开路径配置，为生产包、刀线和预览图分别指定目录。

1. 从 [Releases](https://github.com/Linkangyis/KaPlugin/releases/latest) 下载名称以 `windows-x64.zip` 结尾的压缩包，完整解压后运行 **KaPluginEditor.exe**。Windows 10 / 11 x64 需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。
2. 选 **文件 → 样例 → 插接小屋**，在底部时间轴播放装配。切到 **二维刀模**，选中墙板，查看门窗在轮廓上如何开孔。
3. 选 **生产 → 自动拼板**，再运行 **生产 → 检查 → 生产前完整检查**。通过后，选 **导出 → 导出整套生产包**，指定 ZIP 保存位置。

<table>
<tr><td width="42%"><img src="docs/images/house.png" alt="六片双板材小屋预览，P01 至 P06 与说明书编号相同"></td>
<td>

**想先看一套可编辑的样件？**

打开[双板材小屋工程](docs/mixed-stock-house.kaproj)，用三步装好六片板件。两种板材都厚 2 mm，一种模切，一种激光切割。导出后，在板材索引中找到每种工艺对应的印刷页和刀线。

[跟做一次完整导出 →](docs/getting-started.md)

</td></tr>
</table>

## 设计与制作

| 工作 | 编辑器能做什么 | 参考 |
| --- | --- | --- |
| 画板件 | 毫米轮廓、贯穿孔、插舌和卡槽，二维与三维共用几何 | [操作指南](docs/user-guide.md) |
| 试装 | 记录胶接和插接关系，检查干涉、装入顺序、悬空与掉落 | [生产前检查](docs/production-preflight.md) |
| 做表面 | 正反面分别叠图，材质可平铺，法线可预览或烘焙明暗 | [材质库](docs/real-materials.md) · [法线](docs/normal-maps.md) |
| 做运动 | 齿轮组、齿条、内齿、行星、凸轮、四杆，轴系树和传动关系图 | [机构与打样](docs/gear-prototype-calibration.md) |
| 交付工厂 | 按板材拼板，输出正反 PDF/TIFF、SVG/DXF/AI/兼容 CDR、BOM 和校准条 | [多板材](docs/multiple-stocks.md) · [CDR](docs/cdr-export.md) |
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

## 素材与依赖

扫描材质来自 Poly Haven，逐项来源和 CC0 许可见[素材清单](https://github.com/Linkangyis/KaPlugin/blob/main/public/materials/polyhaven/sources.json)。用于 CDR 交换文件的 ccx-writer-ts 采用 AGPL-3.0-or-later，见[组件声明](https://github.com/Linkangyis/KaPlugin/blob/main/src/vendor/ccx-writer/NOTICE)。便携版内含对应源码、许可证与第三方声明。
