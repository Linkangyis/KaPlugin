# 每板 AI 刀线与 TIFF 印刷

生产 ZIP 现在自动为每块板材增加三个文件，不需要安装 Illustrator、CorelDRAW、Python 或外部转换器。MCP `kap_export_production` 与界面「导出生产包」使用同一流程。

```text
stocks/<板材标识>/sheets/001/
  CUT.ai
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

目前为 RGB 输出，不含专用印厂 ICC 或 CMYK 分色；需要这些处理时由印前流程按实际纸材、油墨和设备处理。经典 TIFF 单文件使用 32 位偏移，超过 4 GiB 时明确拒绝，不会写出损坏文件。

## CDR 状态

**本次没有输出原生 `.cdr`。** 在不依赖外部软件的约束下，目前没有找到可直接采用并完成生产验证的纯 JS/WASM 原生 CDR 写出库。

一些项目虽提供 `cdr_saver`，实际创建的是 CMX/CCX 交换容器。例如 [UniConvertor 的保存入口](https://github.com/sk1-project/uniconvertor/blob/master/src/uc2/formats/cdr/__init__.py) 使用 CMX Presenter，[原生 CDR 转换入口](https://github.com/sk1-project/uniconvertor/blob/master/src/uc2/formats/cdr/cdr_presenter.py) 没有实现从新模型生成对象的逻辑。这与本功能需要的可靠刀线文件不同。

工程包不会把 AI、SVG 或 CMX 换成 `.cdr` 后缀。`manifest.json` 和 `stock-index.json` 的逐板记录明确给出 `formats.cdr.supported:false`；可用的刀线文件是 AI/SVG/DXF。

## 验证

AI 使用独立 PostScript 解释器转换后核验页面尺寸、路径数量、线宽、颜色和孔洞；TIFF 使用独立图像解码器核验像素、物理尺寸、DPI、背翻及分块接缝。验证工具仅用于开发测试，不随客户端运行，也不是客户安装要求。本机未安装 Illustrator/CorelDRAW，因此不声称已在这两款软件中实机打开验证。

验证记录：[实际解码结果](production-art-files-validation.json)。[下载示例生产包](../examples/ai-tiff-production.zip)。
