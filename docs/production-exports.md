# 生产包导出

**桌面导出**　完成拼板后，选择 **导出 → 整套生产包…**，在系统保存窗口选择 ZIP 路径。想先按样件走一遍，请看[双板材小屋教程](getting-started.md)。

**从 0.1.x 升级**　需要 `CUT.cdr` 时请[安装独立扩展](cdr-export.md)。在 **应用配置 → 用户 → 生产包与教程** 勾选 **生产包必须包含 CDR**，可以防止缺少该格式时交付。默认输出可用的刀线格式，使用 `manifest.json` 的 `cutting.formats` 与 `cutting.missing` 核对实际结果。

**按板材取件**　解压后先打开 `stock-index.csv` 核对板材、板号和目录。若零件只使用默认板材，PDF 和 `sheets/` 直接位于根目录。只要有零件使用自定义板材，生产文件就按实际使用的板材放进独立目录。

```text
stock-index.csv                       从这里查板材和目录
stock-index.json                      程序可读索引，含每板路径和 PDF 页码
stocks/default/                       默认板材（有使用时）
stocks/stock-<标识>/                  自定义板材，目录名以索引为准
    BOM.csv                           当前板材的物料清单
    manufacturing.json                当前板材的工艺与排版
    print-front.pdf / print-back.pdf  仅包含当前板材的页面
    calibration.svg                    试插校准条
    sheets/NNN/                       NNN 为全工程板号，可从 002 或更大编号开始
        CUT.svg / CUT.dxf / CUT.ai / CUT.cdr（需扩展）
        print-front.tif / print-back.tif
        print-front-preview.png / print-back-preview.png
tutorial/assembly.pdf                 全套装配说明书
project.kaproj                        可重新编辑的完整工程
```

## 开发接口

入口位于 `src/manufacturing/export-production.ts`。

```ts
exportProduction(
  project: Project,
  options?: { includeTutorial?: boolean },
  onProgress?: (text: string, stageRatio?: number) => void
): Promise<{
  blob: Blob;
  manifest: Record<string, unknown>;
  diagnostics: Diagnostic[];
}>
```

函数只返回 ZIP 内容与记录，不选择本机路径、不写文件、不更改工程。导出开始时复制工程，以同一份参数、素材与排版完成全部文件。调用方负责文件保存、覆盖策略及桌面作业状态。

桌面 UI 在生成前调用原生保存窗口，获得明确 ZIP 路径；取消不会拼板或开始导出。MCP 继续使用 `outputPath` / `overwrite` 参数，不打开交互窗口。本地主机独立提供 2 GiB 导出限额，通过 bootstrap 的 `maxExportBytes` 公布；前端按 Blob 大小预判，后端仍采用流式临时文件和原子提交，避免大请求超过旧 256 MiB 限额时退化成 `Failed to fetch`。

进度回调的第二参数是当前命名阶段的实际完成比例（0–1），不是剩余时间或整个导出的比例。印刷按跨板图块数，教程按生成器进度，压缩按 JSZip 回调计数；无法计量的阶段省略比例。共享服务在生成和写入期间持续维护右下角任务卡，待 `writeOutput` 完成才在 `finally` 中清理；生产前检查作为同一张卡的子阶段显示。

## 使用条件

必须已有 `project.layout`，导出不会自动重排或改变板材编号。先执行 `productionPreflight`；存在 error 时抛出 `EditorError('PRODUCTION_PREFLIGHT_FAILED', ..., {diagnostics})`，不开始印刷渲染。warning 会保留在返回值、`diagnostics.json` 和 manifest 中。

采用 `getManufacturing` 合并默认值；默认 300dpi。板材尺寸、出血、板厚、间隙、工艺、刀缝、双面翻转、套准标记和旋转都来自工程。

## 仅使用默认板材时的 ZIP 文件

```text
project.json                     完整工程与当前排版，素材内嵌
project.kaproj                   可重开工程，资源由 zipProject 打包
BOM.csv                          零件、模块、材料、尺寸与备注
stock-index.csv / stock-index.json 板材和生产文件索引
production-checks.json           完整预检记录
physics-report.json              物理检查结果
manufacturing.json               实际制造参数与排版
print-labels.json                零件旁注编号、正反页位置与尺寸（毫米）
diagnostics.json                 预检结果
manifest.json                    工程版本、坐标、工艺、文件字节数与SHA-256
README.txt                       文件用途、尺寸、双面方向、打印方式
print-front.pdf                  每板一页，正面正式印刷
print-back.pdf                   同页码对应同一板，背面正式印刷
calibration.svg                  试插校准条
sheets/001/CUT.svg               该板的实际切割路径与独立套准层
sheets/001/CUT.dxf               同一排版，毫米DXF
sheets/001/CUT.ai                Illustrator 兼容刀线
sheets/001/CUT.cdr               CorelDRAW 兼容交换文件，需扩展
sheets/001/print-front.tif        正面印刷
sheets/001/print-back.tif         背面印刷
sheets/001/print-front-preview.png
sheets/001/print-back-preview.png
sheets/002/...                   随实际板数增加
tutorial/assembly.html           默认包含，可用includeTutorial:false关闭
tutorial/assembly.pdf
```

每个正式印刷 PDF 页的 MediaBox 都是实际板材宽高，以毫米对应，不是固定 A4/A3。教程 PDF 单独采用 A3 竖版。预览 PNG 最长边不超过1600px，仅用于核对，不能代替正式印刷 PDF。manifest 文件清单记录其他交付文件的 SHA-256，不对自身建立循环摘要。

## 正反面坐标与配准

零件本地 XY 是二维轮廓，Y 向上。`placementPoint` 将轮廓转换为板材左上原点、X 向右、Y 向下，并应用排版旋转 0°/90°。纸板基准不采用零件三维装配位置。

生产图复用 `exportFlatPart` 的同一材质、正反面资产、程序纹理、UV 缩放/旋转和 `flipPrint`。正面图从物理 +Z 观看，背面图从物理 -Z 观看，所以背面图像自身的横向坐标与零件本地 +X 相反。导出先把背面图像还原到物理零件坐标，再应用零件排版旋转，最后翻转整张板材坐标。这样背面文字保持其从背面观看时的方向，孔和边缘又能与正面加工位置对应。

| 板材方向 | 翻纸设置 | 背面PDF坐标 |
| --- | --- | --- |
| 高 ≥ 宽 | long-edge | `(W-x, y)` |
| 高 ≥ 宽 | short-edge | `(x, H-y)` |
| 宽 > 高 | long-edge | `(x, H-y)` |
| 宽 > 高 | short-edge | `(W-x, y)` |

PDF 已处理这些变换，打印时按对应长/短边翻纸，不要额外开启镜像。背面的90°排版也经过同一仿射变换，不能只镜像零件放置位置而遗漏图像方向。

## 出血与刀缝分别处理

正式印刷没有红色 CUT 线。印刷区域使用 `offsetArtworkProfile(part,bleed)` 扩张外轮廓、缩小孔，再按完整区域进行 even-odd 裁切，未占据的缺角和较大孔保持白色。小孔/窄槽若被出血完全覆盖，允许该废料区域印满；这不改变刀线中的孔或槽。

`partLabels` 默认开启，`labelFontSizeMm` 默认 2.5（1.5–8 mm），旧工程缺少这两项时采用默认值。旁注复用 `part.code`，位于全部零件的出血及补偿刀线范围之外，并避开套准标记和其他旁注。自动拼板为旁注留空；手动排版无可用留白时以 `PRINT_LABEL_NO_SPACE` 阻止生产导出，提示重新拼板或调整字号。正反页使用同一位置规划，背面仅翻转位置和引线端点，文字保持正向可读。旁注仅进入印刷 PDF、印刷预览及拼板预览，不写入单片图案、CUT SVG 或 DXF。`print-labels.json` 记录与零件 ID、编号和板号对应的位置，随生产包文件摘要一起交付。

锐角 miter 可能超出“轮廓包围盒+名义出血”。实现读取实际出血轮廓的外伸量，扩大共享纹理输出范围后再裁切，避免尖角出现未覆盖白区。满矩形图像从不直接放入最终印刷页，只有出血轮廓内的部分被绘制。

加工文件调用严格的 `sheetSVG` / `sheetDXF`：

- 模切：几何不做刀缝补偿，kerf 必须为0。
- 激光：外轮廓向外、孔向内，偏移量为 kerf/2；补偿导致孔消失或连接区域数量变化时，由严格 offset 与预检拒绝。

套准标记的中心、十字4mm、圆半径1.25mm和线宽0.2mm与模型中的 registrationSVG 规则一致，位于独立 SVG `REGISTRATION` 层和正式印刷中。DXF 只含 CUT 层；Y向上，数值与SVG/印刷通过板高转换对应。设备只应将 CUT 层用于切割。

校准试条由 `calibrationSVG` 生成，文件内注明名义槽宽与补偿使用方式。它不替代当前工程的实际板材参数。

## 内存与分辨率

每个正式 PDF 页按最多 2048×2048px 的图块依次生成，图块按实际毫米位置写入 PDF。600×450mm 等板材不需要同时建立整张300dpi画布。单页处理完成后释放预览画布，正反PDF顺序输出。零件印刷图采用约64MiB预算的 LRU ImageBitmap 缓存；被淘汰和任务结束时关闭位图。

ZIP 压缩结果按约 1 MiB 的块转存为 Blob，最后组合为输出文件，避免压缩结束时再拼接一份完整 JavaScript `Uint8Array`。视口与说明书场景内部按原图及滤镜组合共享 `THREE.Source`，独立纹理保留每个面的 UV 设置；删除最后一个引用或关闭场景时释放源图。重复使用同一大图不会再为每个面各上传一份完整 GPU 图像。

每个零件纹理仍经过共享的单件渲染器：单边最多8192px、最多3200万像素。超出时预检增加 `PRINT_PART_RASTER_LIMIT` 并阻止导出，不偷偷降低生产dpi。基础输出为 RGB。启用 [CMYK 印刷导出](cmyk-export.md) 后，每种板材另有正反面 CMYK PDF 和每张板的正反面 CMYK TIFF。PDF/X 或专色需要另做印前处理。

## 实测证据

`test/production-export.test.ts` 和 `test/production-export-browser.test.ts` 共5项通过。浏览器测试使用本机隐藏 Edge、临时Vite服务与左右不对称四色贴图，实际生成并解压生产ZIP，不是仅检查函数名称。

覆盖：

- 100×140mm竖版、140×100mm横版，分别验证长边和短边翻转。
- 每个配置两块板，零件含0°和90°排版、非对称缺角、贯穿孔和flipPrint。
- 同一物理点正面黄色 `[255,255,0]`、背面紫色 `[128,0,255]`；90°旋转和双面翻纸后仍一致。
- 大孔和缺角检查点保持白色；1mm窄槽配1mm出血时印刷槽区有色，但模切 CUT 仍保留该槽轮廓。
- 250×180mm、300dpi场景实际采用多图块，并核对每份PDF两页的真实毫米尺寸。
- 激光 kerf=0.2mm 的manifest偏移为0.1mm，刀线与模切不同，DXF声明毫米单位。
- 默认含教程，关闭选项不生成教程；ZIP具有完整工程、参数、BOM与文件SHA-256。
- project.kaproj重新读取后与原工程一致，导出没有改动源数据。
- 锐角出血外伸量超过名义bleed时，纹理包围范围同步扩大。

正反页缩略图已人工查看，本次检查材料位于本机临时目录 `kap-production-check`。所有内容保持本机处理。



每板目录含 AI 和按扩展启用情况生成的兼容 CDR 刀线、正反 TIFF 印刷文件。`kap_export_sheet` 支持 `ai` 和 `cdr`，详见[生产文件格式](production-art-files.md)和[CDR 交换格式](cdr-export.md)。
