# 跟做第一套玩具 · 双板材小屋

[文档目录](README.md) · [下载 Windows 版](https://github.com/Linkangyis/KaPlugin/releases/latest) · [示例工程](mixed-stock-house.kaproj) · [操作手册](user-guide.md)

完成本页后，你会得到一份可重新编辑的工程和一份生产 ZIP。小屋共六片，四面墙用模切板，底座和屋顶用激光板。两种板材都厚 2 mm，按三步胶接。

## 安装与升级

**升级提醒**　需要 CMYK 请安装 [CMYK 印刷导出](cmyk-export.md)。从 v0.2.0 起，CDR 刀线移到[独立扩展](cdr-export.md)。基础版可以直接导出 SVG、DXF、AI 及正反面印刷稿。需要 CDR 时，在交付前安装扩展并确认所需格式。

1. 从 [v0.2.1 下载页](https://github.com/Linkangyis/KaPlugin/releases/tag/v0.2.1) 的 **Assets** 下载 `KaPluginEditor-v0.2.1-windows-x64.zip`。同名的 `.sha256` 文件用于核对下载，GitHub 的 **Source code** 供开发者构建。
2. 升级前先把正在编辑的工程保存为 `.kaproj`，退出旧版。将整个 ZIP 解压到新目录，保留 `static`、`WebView2Loader.dll` 和其他配套文件。
3. 在解压目录运行 **KaPluginEditor.exe**，确认底栏显示 **v0.2.1**。若提示缺少 WebView2，请安装 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。
4. 按 **Ctrl+,** 检查工程与导出目录。旧工程保留自己的参数，新建空白工程使用「新工程默认值」。若换了安装位置，请同步更新快捷方式和 [MCP 客户端配置](mcp.md)，再重新连接。

<details>
<summary>如何验证 ZIP 下载完整？</summary>

把 ZIP 和同名的 `.sha256` 放到同一目录，在该目录打开 PowerShell 并运行以下命令。结果应为 `True`。若为 `False`，请重新下载这两个文件并核对版本号。

```powershell
$file = 'KaPluginEditor-v0.2.1-windows-x64.zip'
$expected = ((Get-Content -LiteralPath "$file.sha256" -Raw) -split '\s+')[0]
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $expected
```

</details>

## 1. 按编号看懂装配

按 **Ctrl+O** 打开便携目录内的 `docs/mixed-stock-house.kaproj`。按 **Ctrl+Shift+S** 另存到自己的工程目录。这里使用随包工程，方便跟着下表核对板材分配。

在底部 **装配步骤** 点击 **播放**，依次查看底座、四面墙和屋顶。点击 **完整装配**，勾选视口下方的 **编号**，将 **爆炸** 滑杆拖到约 58%，即可看到下面的分解效果。拖回 0% 恢复合拢视图。

![小屋分解图，左侧为各片编号，右侧为当前生产板材，底部为装配时间轴](images/production.png)

| 步骤 | 板件 | 片数 | 工艺 |
| --- | --- | ---: | --- |
| A 底座 | P01 铺石底座 | 1 | 激光切割 |
| B 四面墙 | P02 后墙、P03 左侧墙、P04 右侧墙、P05 门窗正立面 | 4 | 模切 |
| C 屋顶 | P06 木板屋顶 | 1 | 激光切割 |

选中 P05，按 **F** 聚焦。切到 **二维刀模** 查看门窗孔，滚轮缩放，按住右键拖动画布。回到 **三维装配** 可以继续查看整屋。

## 2. 拼板并检查连接

1. 选 **生产 → 板材管理**。切换右侧的“当前生产板材”，核对默认板材 4 片、激光板 2 片。更改板厚时，先复核孔槽和连接，再重新拼板。
2. 选 **生产 → 自动拼板**。在弹出的拼板预览里核对各板编号、边距和方向。关闭后可从右侧 **生产 → 查看拼板** 重新打开。
3. 选 **生产 → 检查 → 生产前完整检查**。逐项查看结果。报错时用 **定位相关片件** 找到零件，修正后重新运行检查。

![双板材小屋的完整检查结果，含重力测试和胶接前提](images/preflight.png)

**读懂报告**　图中的 6 片小屋通过了 3 秒重力测试。黄色说明列出重要前提，8 处胶接均按涂胶并固化计算。若要改做免胶插接，需先修改结构并建立相应的插接关系，再检查。实物仍要试切和试装。

## 3. 导出并核对成品

选 **导出 → 整套生产包…** 或点击右上角的 **导出生产包**，选择 ZIP 保存路径。装配教程默认随包生成。右下角的进度按检查、印刷、教程、压缩等阶段分别显示。等写入完成后再解压。

| 要核对什么 | 在 ZIP 中打开 |
| --- | --- |
| 找到每种板材的目录 | 先看 `stock-index.csv`，再进入 `stocks/default/` 和对应的 `stocks/stock-…/` |
| 核对正反印刷 | 板材目录的 `print-front.pdf`、`print-back.pdf`。同一组内页码一一对应，按实际大小打印 |
| 核对某块板的刀线 | 板材目录的 `sheets/NNN/`。选择设备支持的 `CUT.svg`、`CUT.dxf`、`CUT.ai` 或安装插件后使用 [兼容 CDR](cdr-export.md) 其中一种。激光刀线已经补偿刀缝 |
| 获取逐板印刷图 | 与刀线同目录的 `print-front.tif`、`print-back.tif`。带 `preview` 的 PNG 仅供查看 |
| 核对编号与安装顺序 | 根目录的 `BOM.csv`、`tutorial/assembly.pdf`、`tutorial/assembly.html`。印刷旁注位于裁掉的留白区，取件时先对照编号 |
| 修改设计再生产 | 保存根目录的 `project.kaproj`，重新打开后再修改、检查和导出 |

`NNN` 是全工程的板号。只用默认板材时，印刷 PDF 和 `sheets/` 直接放在 ZIP 根目录。更多细节见[生产包结构](production-exports.md)。

## 试试齿轮传动

打开 **文件 → 样例 → 6:1 齿轮滑块**，切到 **理想运转**。单击最左边的输入轮可以选中，按住拖动可手摇。左侧 **轴系 → 查看关系图** 显示传动关系。

选择 **机构 → 新建机构构件 → 参数齿轮…**，输入齿数 **26**、模数 **2 mm**。右侧应显示分度圆 **52.00 mm**。拖动三维预览查看轴孔和板厚。只想看效果时点 **取消**，即可保留原工程。

![外直齿轮参数工具，26 齿和 2 mm 模数对应 52 mm 分度圆直径](images/gear.png)

理想运转用于查看运动关系。实际受载检查属于实验功能。在 **生产 → 工艺与板材参数** 的 **物理稳定性检查** 区域设置每向时长，点击 **应用物理参数** 后保存。默认 1 秒是每个方向的模拟时间，计算耗时取决于模型。详见[机构检查与打样](gear-release-status.md)。
