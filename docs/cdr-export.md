# 刀线扩展与迁移

使用 **KaPlugin Editor v0.2.1 重发版 · EXT 1.3**。按 Ctrl+Shift+X → 浏览 → 刷新，选择 [CorelDRAW Exporter v1.1.0](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/tag/v1.1.0)。旧版 v1.0.0 使用的外部程序入口已经移除。只安装可信来源的扩展，安装后重连 MCP 客户端并查询 `kap_export_formats`。

独立扩展注册单板刀线回调，在插件内执行 SVG 转换和 CDRX 结构校验。支持单板保存和按板材整套输出。扩展名 .cdr，对应 RIFF/CDRX 兼容交换文件。交付前请在工厂环境校准导入比例和路径。无需安装第三方转换程序。

需要阻止格式缺失时，在应用配置的「生产包必需格式」输入 `cdr`，或给 `kap_export_production` 传 `requiredFormats: ["cdr"]`。旧版的专用配置已移除，请重新设置。卸载或禁用后，该格式从可用列表撤销。

[扩展源码和许可](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.1.0) · [文件提供者](extensions/production.md) · [多板材](multiple-stocks.md)
