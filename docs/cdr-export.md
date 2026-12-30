# 使用独立 CorelDRAW Exporter

v0.2.0 的基础编辑器提供 SVG、DXF、AI 刀线。需要兼容 CDRX 时，在 Windows 编辑器按 **Ctrl+Shift+X**，选择 **从文件安装**，打开独立分发的 `kaplugin.coreldraw.kaext`。核对发布者签名指纹后，授权独立 EXE 运行。无需在目标电脑另外安装 Node.js、Python 或 CorelDRAW。

![独立扩展详情](images/coreldraw-extension.png)

1. 用 **生产 → 自动拼板** 检查板幅及工艺。
2. 用 **导出 → 按格式导出刀线 → CorelDRAW · CDRX 兼容刀线**，选择板号。也可在 **导出单板刀线** 的文件格式中选择 CDR。
3. 整套生产包在对应板材的 `sheets/NNN/CUT.cdr` 生成同一份文件。激光刀缝已补偿，按 100% 尺寸导入，避免重复补偿。
4. 输出属于 RIFF/CDRX、32 位 CMX/CCX 交换格式。只有实际刀线和孔洞。现代原生 CDR 编辑文档的保存及目标软件的兼容性，请在实际使用的软件中验证。

卸载、未授权或禁用扩展后，默认生产包继续提供其余格式。查看 `manifest.json` 中的 `cutting.missing`。订单硬性要求 CDR 时，向 `kap_export_production` 传入 `requiredFormats:["cdr"]`，缺少格式会阻止导出。

```json
{"name":"kap_export_formats","arguments":{"scope":"sheet","includeUnavailable":true}}
{"name":"kap_export_sheet","arguments":{"projectId":"工程ID","sheet":0,"format":"cdr"}}
```

转换器独立使用 AGPL-3.0-or-later，扩展包附 LICENSE、NOTICE、source.zip 及第三方声明。详见[许可说明](../LICENSING.md)和[文件接口](extensions/production.md)。
