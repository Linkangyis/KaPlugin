# 安装 CorelDRAW Exporter 并导出兼容刀线

[独立扩展 v1.0.0](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/tag/v1.0.0) · [下载 .kaext](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/download/v1.0.0/kaplugin.coreldraw.kaext) · [校验文件](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/download/v1.0.0/kaplugin.coreldraw.kaext.sha256) · [对应源码](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.0.0)

v0.2.0 基础编辑器内置 SVG、DXF、AI 刀线。需要 `CUT.cdr` 时，请在 Windows x64 桌面版安装这个独立扩展。转换可离线运行，无需另装 Node.js、Python 或 CorelDRAW。

## 安装和升级

- **在线**　按 **Ctrl+Shift+X → 浏览 → 刷新**，选择 **CorelDRAW Exporter → 下载并检查**。若使用自定义目录，见[恢复官方源](https://github.com/Linkangyis/KaPluginExtensionRegistry#添加目录)。
- **离线**　将 `kaplugin.coreldraw.kaext` 原样复制到目标电脑，在扩展中心点 **从文件安装**。请勿把 GitHub 的源码 ZIP 当成安装包。
- **旧版迁移**　从 0.1.x 升级需安装一次扩展。若已安装本地验收签名的同名扩展，请在扩展中心卸载旧包，核对下列正式发布信息后重新安装。发布者不一致时，编辑器会拒绝直接覆盖。

| 核对项 | v1.0.0 正式包 |
| --- | --- |
| 扩展 ID | `kaplugin.coreldraw` |
| 发布者公钥 SHA-256 | `121d9caa6b0fc1ea1c8376e5dbd575f4b0278486f16c1fd17a6e900a99acfc75` |
| 安装包 SHA-256 | `543e677b818fb2291d7d08f12a4286826183c808ae0c1817453e6861fad29e17` |
| 请求权限 | `native.execute`、`production.write`、`ui.contribute` |

原生扩展会以当前 Windows 用户的权限运行独立 EXE。请在安装窗口确认发布者、摘要和用途。若与[发布页](https://github.com/Linkangyis/KaPluginCorelDRAW/releases/tag/v1.0.0)不符，请取消安装。

![独立扩展详情](images/coreldraw-extension.png)

## 导出与验收

1. 用 **生产 → 自动拼板** 检查板幅及工艺。
2. 用 **导出 → 按格式导出刀线 → CorelDRAW · CDRX 兼容刀线**，选择板号。也可在 **导出单板刀线** 的文件格式中选择 CDR。
3. 整套生产包在对应板材的 `sheets/NNN/CUT.cdr` 生成同一份文件。激光刀缝已补偿，按 100% 尺寸导入，避免重复补偿。
4. 输出属于 RIFF/CDRX、32 位 CMX/CCX 交换格式。只有实际刀线和孔洞。现代原生 CDR 编辑文档的保存及目标软件的兼容性，请在实际使用的软件中验证。

卸载、未授权或禁用扩展后，默认生产包继续提供其余格式。查看 `manifest.json` 中的 `cutting.missing`。订单硬性要求 CDR 时，请在 **应用配置 → 用户 → 生产包与教程** 勾选 **生产包必须包含 CDR**。自动化任务可向 `kap_export_production` 传入 `requiredFormats:["cdr"]`，缺少格式会阻止导出。

```json
{"name":"kap_export_formats","arguments":{"scope":"sheet","includeUnavailable":true}}
{"name":"kap_export_sheet","arguments":{"projectId":"工程ID","sheet":0,"format":"cdr"}}
```

转换器独立使用 AGPL-3.0-or-later，扩展包附 LICENSE、NOTICE、source.zip 及第三方声明。详见[许可说明](../LICENSING.md)和[文件接口](extensions/production.md)。
