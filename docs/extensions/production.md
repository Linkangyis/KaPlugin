# 生产扩展与 MCP

[开发指南](README.md) · [内置工具的参数](../mcp-tool-index.md) · [生产包目录](../production-exports.md)

## 查询能力

每次导出前调用 `kap_export_formats`。可传 `scope` 为 sheet、production、project、image、media、all。为定位已安装但不可用的扩展，传 `includeUnavailable:true`。返回 generation 和 formats 数组，每个条目有 id、provider、scope、available，以及可选的 version、reason、info。相同的入口也适用于浏览器版的本地命令层。

```json
{"name":"kap_export_formats","arguments":{"scope":"sheet","includeUnavailable":true}}
```

默认生产包含内置格式和所有 enabledByDefault 未关闭的可用刀线。需要 CDR 的订单必须显式传入 requiredFormats，避免交付缺项。

```json
{"name":"kap_export_production","arguments":{"projectId":"工程ID","background":true,"requiredFormats":["cdr"],"includeTutorial":true}}
```

用返回的 jobId、projectId 轮询 `kap_export_production_status`，完成后传 `includeResult:true` 取回路径。检查 manifest.cutting.formats、providers 和 missing。耗时长可调用对应 cancel。失败时先读错误，未确认写入结果前不要重放请求。单板导出传 `kap_export_sheet` 的 sheet 和 format，sheet 为从 0 开始的全局板号。

## 注册文件提供者

使用 EXT API 1.3，清单中声明 `moduleFormat: "esm"`，并指定 `main: "dist/extension.js"`。单板刀线和印刷扩展都需要 production.write，读取印刷图块还要申请 print.pixels。先声明贡献点，再在 activate(ctx) 中用一致的 ID 注册函数。无需改动主程序。

```ts
ctx.exporters.register('plot', ({ svg, width, height }) => {
  return encodePlot(svg, width, height);
});
ctx.print.register('press', async event => {
  // 按 sessionId 分开管理不同导出任务，自行完成文件编码。
  return jobs.handle(event);
});
```

| 清单或阶段 | 参数与返回 |
| --- | --- |
| exporters | 例如 `{"id":"plot","title":"绘图文件","info":{"mime":"application/octet-stream","preferred":true}}`。回调接收 sheet、svg、format、width、height，返回字符串、Uint8Array 或 ArrayBuffer。preferred 允许提供者建议默认格式 |
| printOutputs | 例如 `{"id":"press","title":"印厂输出","type":"files","format":"Press"}`。enabledByDefault 为 false 时只响应 requiredFormats。ID 需唯一 |
| setup | 每次导出初始化，返回可选元数据 channels、profile、options。初始化失败时插件需自行释放未完成的任务 |
| beginSide、beginSheet | 正面或背面开始、单板开始。板材、全局板号、页码、宽高像素、毫米和块尺寸由回调提供 |
| tile | pixels 为 RGBA8 的 Uint8Array，含防接缝边界。pixelsWide 和 pixelsHigh 为完整尺寸，左上角 left、top。核心区域为 x、y、width、height。box 为 PDF 放置框，单位毫米。原稿已按背面对齐。插件可自行将像素所有权传入自己的线程 |
| endSheet、endSide | 分别返回一个 TIFF 与一个 PDF 文件，支持 Blob、ArrayBuffer 或 Uint8Array。主机用声明的 ID 添加文件后缀，写入对应板材目录 |
| dispose | 每次导出完成或失败后清理。取消信号用 ctx.tasks.signal，插件卸载用 ctx.signal |
| pixels 兼容模式 | RGB 或 Gray 可使用 type 为 pixels 的回调，返回与完整图块大小相符的 3 或 1 通道 Uint8Array，使用通用编码器 |

通过清单 files 列出自带资源，用 `ctx.resources.read(path)` 读取独立的二进制数据。配置项可声明 `type: "file"`、accept、command 并申请 files.import。用户选择文件后，命令收到 name 和 bytes，返回 `{name}` 才写入设置，拒绝时抛出错误。通过 `await ctx.settings.readFile(id)` 读取已选数据。配置元数据从 `ctx.settings.get(id, fallback)` 获取。

完整实现见 [CMYK 印刷插件](https://github.com/Linkangyis/KaPluginCMYK/tree/v1.1.0/src) 和 [CDRX 刀线插件](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.1.0/src)。提供者自行管理专用依赖、文件验证、后台任务和清理。

### 印刷生命周期

订阅方需有 `production.inspect`。此类通知仅用于观察，不能取消导出或修改输出。要阻止不合规的订单，请使用生产检查提供者。回调中不要等待同一导出完成。

| 事件 | 时机 |
| --- | --- |
| onDidChangePrintProfile | 修改或恢复扩展配置 |
| onWillPrint / onDidPrint / onDidFailPrint | 印刷阶段开始、完成或导出异常 |
| onWillPrintSide / onDidPrintSide | 当前板材的一面 |
| onWillPrintSheet / onDidPrintSheet | 单张板进入和结束 |
| onDidRenderPrintTile / onDidConvertPrintTile | 共享原稿绘制、每个额外方案的图块转换完成。只传几何与任务信息 |
| onDidWriteProductionFile | 文件写入 ZIP，含相对路径和摘要信息 |
| onWillPackageProduction / onDidPackageProduction | 最终归档开始与完成。归档完成不代表用户已保存文件 |

构建后执行 `node scripts/test-extension-events.mjs` 测试动态注册、提交否决与灰度转换。签名 CMYK 包可运行 `node scripts/test-cmyk.mjs <包路径> [自选ICC路径]` 测试。测试在隔离浏览器会话中进行。

## 实现文件提供者

| 贡献点 | 接收 | 返回 |
| --- | --- | --- |
| importers | name、text | 通过「打开工程」、拖放或 `kap_project_open` 按后缀匹配，解析 UTF-8 文本。需要菜单时由插件[在清单中声明](README.md#只注册导入格式或提供自己的菜单)。 |
| exporters | sheet、svg、width、height、format | UTF-8 文本或 `{base64:"..."}`，不得返回文件路径。格式 ID 对应文件后缀 |
| validators | id 和只读工程快照 | 空数组表示通过，问题数组每项有 message 和可选 partId |
| productionPackage | scope 为 project、stock、sheet，后两者有 stockId，单板有 sheet | 数组 `[{name:"list.txt",text:"..."}]` 或每项的 base64 数据 |
| tutorialTemplates | TutorialBook | 由工程单选，插件自行绘制 PDF 和 HTML 页面，见[模板开发](tutorial-templates.md) |
| tutorial | steps | 旧版 type 为 template 时仅在工程选中后调用，返回 `{title,annotations:{[stepId]:说明文字}}`，给现有步骤追加标注。type 为 page 时返回 `[{title:"装配提示",lines:["核对编号"]}]`，追加到 PDF 和 HTML。其他类型返回附加文件数组 |

扩展导出器接收的是毫米制 SVG。只有 CUT 外轮廓与贯穿孔，已经按板材决定是否补偿刀缝，无旁注和套准。附加文件进入对应范围的 `extensions/<插件ID>/<贡献ID>/`，不能覆盖标准文件。插件需授权 production.write。通过 `enabledByDefault:false` 可把格式设为仅按需输出。转换失败、内容为空或缺少指定格式时停止写出。

以下清单片段附加一种 PLT 输出，脚本需用 ctx.commands.register 注册 emit。实际转换算法由开发者提供。

```json
{
  "commands":[{"id":"emit","title":"生成 PLT 路径"}],
  "exporters":[{"id":"plt","title":"PLT 轮廓","command":"emit","enabledByDefault":false}]
}
```

## 生产检查

声明 production.inspect 和 project.read，参考[示例实现](../../examples/extensions/check/src/index.ts)。用户在扩展的 **功能** 下勾选当前工程必检。检查的完整 ID 为 `examples.check:minThickness`。普通检查失败为警告，必检失败、缺失或中断会拦截生产。卸载必检扩展后，工程记录继续保留，可在 **扩展中心 → 设置 → 工程必检** 逐项确认取消必检。修改后保存工程并重新检查。内置检查始终执行。

## 注册 MCP

使用 mcp 权限并在 contributes.mcp 声明工具。命名空间由宿主生成。例如 examples.mcp 的 count 对应 `kap_ext_examples_mcp_count`。Schema 采用内联 object，确保设置 additionalProperties 并明确写入所需的 expectedRevision。MCP 收到的参数通过 Go 与前端两次校验。

```json
{
  "commands":[{"id":"count","title":"片数","readOnly":true,"exposed":true}],
  "mcp":[{"id":"count","command":"count","readOnly":true,
    "inputSchema":{"type":"object","properties":{"minThickness":{"type":"number","minimum":0}},"additionalProperties":false}}]
}
```

| 工具 | 典型用法 |
| --- | --- |
| kap_import_formats / kap_export_formats | 查看当前可用格式和原因 |
| kap_extension_list | 读取已安装扩展、版本、启用和运行状态 |
| kap_extension_get | 传 id 获取声明与权限 |
| kap_extension_commands | 列出允许从 MCP 调用的命令，可传 id 筛选 |
| kap_extension_tools | 查询动态工具的完整 Schema |
| kap_extension_invoke | 传 id、command、args，可选 projectId、expectedRevision。只允许 exposed 命令 |
| kap_extension_diagnostics | 传 id 查执行次数、耗时与扩展日志 |

STDIO 注册表定期同步，客户端支持 tools/list_changed 时会收到变化通知。旧客户端可直接查询 kap_extension_tools 或重连。AI 不能安装扩展、授权或执行任意脚本。

## 常见错误

| 代码 | 处理 |
| --- | --- |
| FORMAT_UNAVAILABLE | 查询 scope=sheet，检查插件、平台和启用状态 |
| EXTENSION_EXPORT_FAILED | 根据 sheet 与 provider 定位转换失败的插件和板号 |
| REQUIRED_EXTENSION_MISSING | 重新安装并启用对应必检项，或由用户明确调整工程要求 |
| EXTENSION_CHECK_FAILED | 在扩展中心查看日志及检查返回值 |
| EXTENSION_FORBIDDEN | 检查授权、exposed、只读标记和声明 |
| EXTENSION_BUSY | 当前生产任务完成后再更新插件 |
| REVISION_CONFLICT | 重新获取工程快照和 revision，根据新状态生成命令 |
| EXTENSION_STOPPED | 检查用户取消、强制停止或 Worker 异常 |

发生错误时已存在的工程、生产包和旧安装目录应保留。日志只记录必要摘要，插件不应输出图片正文或令牌。
