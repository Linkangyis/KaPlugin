# 每板 AI / CDR 刀线与 TIFF 印刷

每块板含 SVG、DXF、AI、正反面 TIFF 与预览图。安装[独立 CDR 扩展](cdr-export.md)后自动添加兼容 CDR。MCP 的 `kap_export_production` 与桌面版的 **导出 → 整套生产包…** 使用同一套输出逻辑。

```text
stocks/<板材标识>/sheets/001/
  CUT.ai
  CUT.cdr（需独立扩展）
  CUT.svg
  CUT.dxf
  print-front.tif
  print-back.tif
  print-front-preview.png
  print-back-preview.png
```

只有默认板材的旧工程继续使用根目录 `sheets/001/`，兼容原有文件路径。正反 PDF、板材 BOM 和校准条仍保留在各板材文件夹中。

## AI 刀线

`CUT.ai` 使用 Adobe Illustrator 5 兼容的 PostScript 矢量语法，适合支持旧版 AI/EPS 的设计与切割软件；它不是现代 AI 的 PDF/PGF 私有编辑格式。

- 真实 1:1 板幅；坐标按 72 point/inch 从毫米换算，保留高精度。
- 独立 `CUT` 图层，红色、0.01 mm 细线、闭合轮廓，无填充。
- 外轮廓、孔洞、旋转和激光刀缝补偿与同板的 SVG/DXF 一致。
- 没有旁注文字、套准标记或额外板框，避免把这些当刀线。
- 激光模式已按板材参数补偿刀缝；切割软件中不要重复补偿。

独立导出也支持：

```json
{"name":"kap_export_sheet","arguments":{"projectId":"工程ID","sheet":0,"format":"ai","outputPath":"D:\\Output\\CUT.ai"}}
```

完整生产检查仍然生效。

## TIFF 印刷

`print-front.tif`、`print-back.tif` 为 RGB、每通道 8 位、无损 TIFF，与正式 PDF 使用同一套全尺寸生产像素，包含当前板材的出血、旁注编号、套准和背面翻转。没有刀线。已启用的法线印刷明暗也会保留。

TIFF 采用 2048 像素分块与浏览器原生 Deflate 无损压缩，不建立整板大画布。每板单独编码和释放临时资源；`*-preview.png` 仍是缩略图，不能代替 TIFF/PDF。

由于像素数量须取整数，TIFF 的 X/Y DPI 标签按实际像素和真实毫米板幅计算，可能略带小数；这样文件的物理尺寸保持准确。不要再次镜像背面，不要使用“适应纸张”改变尺寸。

基础版保留 RGB 印刷输出。启用 [CMYK 印刷导出](cmyk-export.md) 后，按内置或印厂 ICC 另附四通道 PDF 和 TIFF。经典 TIFF 单文件使用 32 位偏移，超过 4 GiB 时明确拒绝，不会写出损坏文件。

## CorelDRAW 兼容 CDR

安装独立的 CorelDRAW Exporter 后，每板新增 `CUT.cdr`，支持界面单板导出及 MCP `kap_export_sheet format:"cdr"`。

输出采用 CorelDRAW 兼容的 RIFF/CDRX（32 位 CMX/CCX 交换格式），用途限于切割路径交换。每板独立写入实际纸张尺寸与已补偿的闭合 CUT 刀线，无填充、编号或套准标记。转换失败会拒绝交付，不能将其他格式改名代替。

`manifest.json` 和 `stock-index.json` 的逐板记录在启用该格式时包含 `cutCDR` 路径及 `formats.cdr` 的容器、编码、转换器版本和 `native:false` 语义；兼容输出 `supported:true`。[完整说明及验证](cdr-export.md)。

## 验证

AI 使用独立 PostScript 解释器转换后核验页面尺寸、路径数量、线宽、颜色和孔洞；TIFF 使用独立图像解码器核验像素、物理尺寸、DPI、背翻及分块接缝。验证工具仅用于开发测试，不随客户端运行，也不是客户安装要求。本机未安装 Illustrator/CorelDRAW，因此不声称已在这两款软件中实机打开验证。

[AI 和 TIFF 解码验证记录](production-art-files-validation.json) · [用双板材小屋生成本版生产包](getting-started.md) · [兼容 CDR 的文件结构](cdr-export.md)
