# CorelDRAW 兼容 CDR 刀线输出

编辑器内置用户提供的 ccx-writer-ts 0.2.0，实现离线 SVG → `.cdr`。无需安装 Python、Node.js、CorelDRAW 或其他转换软件来执行导出。

文件内部为 **RIFF/CDRX、32 位 CMX/CCX 交换格式**，用于 CorelDRAW 兼容打开，不是现代 CorelDRAW 原生 ZIP/CDRM 文档。程序确实写入矢量路径和页面数据，不是把 SVG 或 AI 改扩展名。

## 输出位置和操作

- 整套生产 ZIP：每种板材独立目录中的 `sheets/NNN/CUT.cdr`，与 `CUT.ai`、`CUT.svg`、`CUT.dxf` 和正反面 TIFF 同板对应。
- 界面：「导出单板刀线…」选择板号及兼容 CDR，确认后选择本机保存位置。选项注明板材 ID 和实际板幅；取消保存不会导出。
- MCP：`kap_export_sheet` 使用 `format:"cdr"`，`sheet` 是从 0 开始的全局板号；返回实际保存路径和 `formatInfo`。

```json
{"name":"kap_export_sheet","arguments":{"projectId":"工程ID","sheet":0,"format":"cdr","outputPath":"D:\\Output\\CUT.cdr"}}
```

生产预检仍然适用。没有通过检查、转换异常或文件写入失败时不会报告导出成功；默认不覆盖同名文件。

## 制造约定

每板明确写入自己的真实毫米板幅，不用图形包围盒冒充纸张。保持拼板位置和 90° 旋转，孔洞为闭合子路径。激光刀缝与原 SVG/DXF/AI 共用轮廓补偿，不应再次补偿。

CDR 只包含 `CUT` 图层的红色、0.01 mm、无填充闭合刀线，不含零件编号、板框、套准标记或印刷图。打印内容仍使用对应 TIFF/PDF；以 100% 实际尺寸打开切割文件。转换失败时明确报错，不会省掉不支持的轮廓后继续交付。

## 验证和来源

独立解码器读取压缩 RIFF、页面标签、全部路径点、闭合标记、笔宽和颜色，核对不同板材及孔洞。浏览器运行经过原转换器的逐字节对照，不依赖 Node 全局或网络。实际 ZIP 另核对每个文件的 SHA-256 与 TIFF 回归。[验证记录](cdr-export-validation.json)；[双板材示例生产包](../examples/cdr-production.zip)。

本次应用生成的文件未在 CorelDRAW 中实机打开，因此不将二进制核验声称为所有 CorelDRAW 版本的导入保证。上游 README 记录了其示例曾获用户确认可打开。

源码来源 `D:\XListCom\CcxWriterTs\TypeScript`，该目录未修改。许可证为 AGPL-3.0-or-later，保留 UniConvertor、Ihor E. Novikov、SharkFoto 的版权与来源。安装目录 `licenses/frontend/ccx-writer-ts/` 包含原始及适配源码、LICENSE、NOTICE；`source/KaPluginEditor-source.zip` 包含应用集成与本机构建源码。没有向外上传或发布这些源码。
