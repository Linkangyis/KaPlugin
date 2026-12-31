# @kaplugin/sdk

[多级菜单和自定义窗口](../docs/extensions/README.md#在扩展菜单中添加子菜单) 在 `extension.json` 的 `contributes.menus` 和 `contributes.views` 声明。可用 `MenuContribution` 检查菜单类型。`ctx.commands.register` 绑定命令处理函数。

Extension API 1.4。参阅[随包程序、任务与输出](../docs/extensions/native-tools.md)。通过 [说明书模板](../docs/extensions/tutorial-templates.md) 的清单绑定、模板自定义纸张列表、自绘参数窗口和 Canvas 页面编排生成 PDF 与离线 HTML。支持[注册事件和读取上下文](../docs/extensions/hooks.md)、[ICC 及像素回调](../docs/extensions/production.md)。新增 [投影和几何查询](../docs/extensions/projection.md)、双视图叠加绘制以及投影工具挂载位置。入口 defineExtension 接收 activate(ctx) 和可选的 deactivate()。类型见 index.d.ts，清单见 extension.schema.json。详细示例见[开发指南](../docs/extensions/README.md)。
