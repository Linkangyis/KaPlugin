# 纸构手册

这是一个独立的 EXT 1.4 说明书模板示例。只用公开 SDK、CLI 和浏览器 Canvas。清单声明模板与可选的配色窗口，源码负责封面、模块索引、装配页、补充说明和 PDF / HTML 页内跳转。

已打包的插件名为 `examples.fieldguide.kaext`。在 0.2.3 的扩展中心选择「从文件安装」。然后在右侧工程页选择「纸构手册」，选择适用纸张后预览并应用。

| 纸张 ID | 成品尺寸 | 排版 |
| --- | --- | --- |
| `a4` | 210 × 297 mm | 默认竖版，三组零件索引，步骤上下排列 |
| `square` | 180 × 180 mm | 方形封面，索引按可用高度分页 |
| `wide` | 240 × 160 mm | 横向封面，双步模式左右分栏 |

在 `extension.json` 的 `contributes.tutorialTemplates[].papers` 声明自己支持的毫米宽高。第一项为默认。插件从 `book.width`、`book.height` 计算内容区、栏数与分页，图形与可点击区域共用坐标。新增纸张时请一并调整排版并核对所有页面。

## 从便携版重新打包

在有 Node.js 24 的环境中，从解压目录运行下列命令。输出目录应使用新的目录名。

```powershell
npm.cmd install --prefix cli --no-audit --no-fund
node cli/kap-ext.mjs validate examples/extensions/fieldguide
node cli/kap-ext.mjs package examples/extensions/fieldguide ./my-templates
```

编辑器不需要安装编译工具。安装自有改版前，请更换清单中的扩展 ID、发布者和版本。详见[说明书模板开发](../../../docs/extensions/tutorial-templates.md)。示例使用项目的 MIT 许可。
