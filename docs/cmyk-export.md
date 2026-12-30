# CMYK 印刷导出

[使用指南](user-guide.md) · [生产包目录](production-exports.md) · [插件源码](https://github.com/Linkangyis/KaPluginCMYK) · [印刷开发接口](extensions/production.md)

需要把图案交给采用 CMYK 的印厂时，可在同一个生产包中保留 RGB 原稿，并为每种板材增加一套嵌入 ICC 的双面印刷文件。三维预览、刀线、编号位置和教程沿用原流程。普通图片导出与单板刀线导出不触发分色。

## 安装和配置

1. 使用 **KaPlugin Editor v0.2.1 重发版 · EXT 1.3** 或兼容新版，按 **Ctrl+Shift+X → 浏览 → 刷新**。选择 **CMYK 印刷导出**，点 **下载并检查**。离线使用时从[独立发布页](https://github.com/Linkangyis/KaPluginCMYK/releases/tag/v1.1.0)下载 `kaplugin.cmyk.kaext`，选择 **从文件安装**。
2. 核对发布者 KaPlugin、标识 `kaplugin.cmyk`、包摘要与权限。v1.1.0 的签名公钥 SHA-256 为 `454986e84e197466751b893811adad0627d73e8a25ca5ab99c4e86db69135dda`。从旧版升级请重新导入印厂配置。插件直接在编辑器页面运行，自行启动分色线程、嵌入 ICC 并编码。扩展申请读取图块、生产输出、导入用户选择的配置文件与只读 MCP 查询。无需启动外部程序。
3. 进入 **已安装 → CMYK 印刷导出 → 设置**。默认配置为 FOGRA39L Coated。使用印厂指定的配置时点 **导入印厂 ICC…**，选择印厂提供的 CMYK 输出配置（ICC v2/v4 或 ICM）。不接受显示器、RGB 或损坏的配置。验证通过后设置在本机生效，可恢复内置配置。
4. 选择相对比色（默认）或感知，确认黑点补偿和纯黑选项。默认把所有纯黑像素设为 C0 M0 Y0 K100，包括照片中的纯黑。要完全遵循 ICC，请关闭纯黑选项。一次导出中所有板材共用一份 ICC，需要不同纸张曲线时请分批输出。

![分色配置与纯黑选项](images/cmyk-v021.png)

## 交付给印厂

通过 **生产 → 检查** 后生成生产 ZIP。先读 `stock-index.csv`。使用自定义板材时在对应 `stocks/<板材标识>/` 下取件，只有默认板材时直接在 ZIP 根目录取件。

| 文件 | 内容 |
| --- | --- |
| `print-front.pdf`、`print-back.pdf` | 原 RGB 正反面拼版 |
| `print-front-cmyk.pdf`、`print-back-cmyk.pdf` | 追加的 CMYK 多页 PDF，按当前板材的板号排序 |
| `sheets/001/print-front.tif`、`sheets/001/print-back.tif` | 原 RGB 单板图 |
| `sheets/001/print-front-cmyk.tif`、`sheets/001/print-back-cmyk.tif` | 追加的 CMYK 四通道单板图，8 位/通道 |

`manifest.json` 的 `printing.variants` 记录扩展版本、ICC 名称、SHA-256 和转换选项。通过 `stocks[].printVariants.cmyk` 和 `sheets[].printVariants.cmyk` 定位实际文件。停用扩展可恢复仅输出 RGB。若自定义配置丢失或转换失败，请重新导入或恢复内置配置再导出。

CMYK 稿是嵌入 ICC 的栅格 PDF 和 TIFF。若需 PDF/X、专色或特定总墨量，请在交印前与印厂确认。只交付约定的一套文件，避免再次分色。按原尺寸校准纸张、套准、背面方向和色差，勿仅凭屏幕预览确定印刷颜色。

## 自动化

先调用 `kap_export_formats` 并设置 `scope` 为 `production`，查找可用的 `cmyk`。通过 `kap_ext_kaplugin_cmyk_settings` 读取配置。订单必须包含 CMYK 时显式指定格式，插件缺失或停用时会阻止该次交付。

```json
{
  "name": "kap_export_production",
  "arguments": {
    "projectId": "当前工程 ID",
    "requiredFormats": ["cmyk"],
    "background": true
  }
}
```

用 `kap_export_production_status` 查询返回的任务。若还要求 CDR，安装独立 CDR 扩展并传入 `["cmyk", "cdr"]`。
