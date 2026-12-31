# @kaplugin/sdk · 1.4.0

为 [KaPlugin Editor v0.2.3](https://github.com/Linkangyis/KaPlugin/releases/tag/v0.2.3) 编写应用内扩展。普通用户直接安装 `.kaext`。开发者使用便携版里的 `sdk/` 和 `cli/` 即可独立构建。

[开发指南](../docs/extensions/README.md) · [完整类型](index.d.ts) · [清单 Schema](extension.schema.json) · [API 索引](../docs/extensions/api.md) · [CLI](../cli/README.md)

## 先选一条路径

| 目标 | 文档 | 可运行代码 |
| --- | --- | --- |
| 增加命令、二级菜单、快捷键和自绘窗口 | [菜单声明](../docs/extensions/README.md#在扩展菜单中添加子菜单) · [消息通道](../docs/extensions/hooks.md) | [菜单与工具窗](../examples/extensions/menu) |
| 创建板件、控制刀模和三维画布 | [Hook 与上下文](../docs/extensions/hooks.md) | [建板](../examples/extensions/board) · [绘制](../examples/extensions/draw) · [测距](../examples/extensions/measure) |
| 开槽、投影与几何查询 | [几何 API](../docs/extensions/projection.md) | [五舌练习](../examples/extensions/projection) |
| 接入检查和 MCP | [生产与 MCP](../docs/extensions/production.md) | [板厚检查](../examples/extensions/check) · [AI 统计](../examples/extensions/mcp) |
| 设计说明书与纸张 | [模板与绘图](../docs/extensions/tutorial-templates.md) | [纸构手册](../examples/extensions/fieldguide) |
| 带 EXE、读取表面、显示进度、保存结果 | [原生工具与任务](../docs/extensions/native-tools.md) | [KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio) |
| 处理印刷图块和刀线 | [生产文件接口](../docs/extensions/production.md) | [CMYK](https://github.com/Linkangyis/KaPluginCMYK) · [CorelDRAW](https://github.com/Linkangyis/KaPluginCorelDRAW) |

## 运行第一个插件

在 Windows 便携版根目录打开 PowerShell，使用 Node.js 24。编辑器源码仓库已运行 `npm ci` 时可跳过第一条安装命令。

```powershell
npm.cmd install --prefix cli --no-audit --no-fund
node cli/kap-ext.mjs create my-board
node cli/kap-ext.mjs validate my-board
node cli/kap-ext.mjs test my-board
node cli/kap-ext.mjs package my-board my-output
```

按 **Ctrl+Shift+X → 从文件安装** 选择 `my-output/local.my-board.kaext`，授权后从 **扩展 → Hello my-board** 运行。修改 `my-board/src/index.ts` 后重新打包，请使用新的输出目录。

1. 在 `extension.json` 的 `contributes` 中声明命令、菜单、视图、模板或工具，按需申请权限。
2. 在 `activate(ctx)` 绑定处理函数。入口运行在编辑器页面，插件按需启动自己的 Worker。耗时任务支持取消，资源在停用时释放。
3. 通过 `ctx.workspace.edit` 提交工程改动，传入预期版本。取景、预览和查询不必写入工程。
4. 分发前阅读[安装、签名与权限](../docs/extensions/distribution.md)。只安装可信扩展，尤其注意 `native.run` 代表本地程序执行权限。

## 获取八个官方演示插件

进入 **扩展中心 → 设置 → 扩展源**，保留已有源并另起一行粘贴以下地址。点击 **应用**，再到 **浏览 → 刷新**。也可直接从 [Demo 目录](https://github.com/Linkangyis/KaPluginExtensionRegistry/tree/main/Demo)下载签名包。

```text
https://raw.githubusercontent.com/Linkangyis/KaPluginExtensionRegistry/main/Demo/index.json
```

演示包签名公钥指纹为 `b13fabd1531bce989d67385484a35934374fc8f49d7832ef9b97f6706299b5d0`。示例和 SDK 的自有代码使用 [MIT](../LICENSE)。
