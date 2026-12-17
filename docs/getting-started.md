# 用双板材小屋完成第一次导出

[返回文档](README.md) · [下载小屋工程](mixed-stock-house.kaproj)

## 安装

从 [GitHub Releases](https://github.com/Linkangyis/KaPlugin/releases/latest) 选择 Windows x64 ZIP，完整解压到可写目录。运行 `KaPluginEditor.exe`，让同目录的 `WebView2Loader.dll` 和 `static` 保持原位。如果提示缺少 WebView2，安装 [Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) 后再启动。升级时先保存工程，再解压到新目录。

要核对下载文件，在下载目录打开 PowerShell，运行 `Get-FileHash .\KaPluginEditor-v0.1.1-windows-x64.zip -Algorithm SHA256`。将结果与同名 `.sha256` 文件首列比较。

## 从六片板件开始

1. 选择 **文件 → 打开工程**，打开解压目录中的 `docs/mixed-stock-house.kaproj`。用 **Ctrl+Shift+S** 另存一份，保留原件。
2. 在层级树选 P06，按 **F** 聚焦屋顶。切换到二维刀模查看轮廓，回到三维装配后播放底部的三个装配步骤。图中的编号会出现在生产清单与图解中。
3. 打开 **生产 → 板材管理**。两种板材都是 2 mm，默认板材用于模切，另一种用于激光切割。外观贴图可以复用，制造参数要按实测板材分别填写。
4. 执行 **生产 → 自动拼板**，通过右侧生产面板查看拼板。修改板厚或改派板材后，要复核孔槽并重新拼板。
5. 执行 **生产 → 检查 → 生产前完整检查**。遇到错误时，用“定位相关片件”检查发生干涉的零件或装配步骤。修正后重新运行。
6. 通过后选 **导出 → 导出整套生产包**，指定 ZIP 路径，勾选生成装配教程。等待右下角导出完成，再解压生产包。

![双板材小屋，P06 是最后装入的屋顶](images/house.png)

## 如何核对文件

- 先读 `stock-index.csv`，按板材 ID 找到 `stocks/` 下的子目录。仅使用默认板材的工程会把生产文件放在根目录。
- 每组的 `print-front.pdf` 和 `print-back.pdf` 按页对应。使用 100% 实际大小，背面已处理翻转。旁注编号位于图案与出血范围外。
- 每板 `sheets/NNN/` 下可选 `CUT.svg`、`CUT.dxf`、`CUT.ai` 和 `CUT.cdr`，以及正反 TIFF。NNN 是整个工程的板号，PDF 内页码见 `manifest.json`。导入激光刀线时避免重复补偿。
- 用 `BOM.csv` 对照板件，用 `tutorial/assembly.pdf` 核对安装方向。保留 `project.kaproj` 供后续修订。

## 试试会动的样例

打开 **文件 → 样例 → 6:1 齿轮滑块**，在底部选“理想运转”。单击输入轮可以选中，按住拖动可手摇。左侧“轴系”页顶部可以打开传动关系图。

通过 **生产 → 工艺与板材参数 → 物理稳定性检查** 修改机构每向时长，点“应用物理参数”后保存。1 秒指每个方向模拟的运动时长，计算耗时受板件数量和几何复杂度影响。选择完整输入周期时，程序按传动比和转速确定时长。
