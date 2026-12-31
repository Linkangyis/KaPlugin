# 纸构手册

这是一个独立的 EXT 1.4 说明书模板示例。只用公开 SDK、CLI 和浏览器 Canvas。清单声明模板与可选的配色窗口，源码负责封面、模块索引、装配页、补充说明和 PDF / HTML 页内跳转。

已打包的插件名为 `examples.fieldguide.kaext`。在 0.2.3 的扩展中心选择「从文件安装」。然后在右侧工程页选择「纸构手册」，预览并应用。

## 从便携版重新打包

在有 Node.js 24 的环境中，从解压目录运行下列命令。输出目录应使用新的目录名。

```powershell
npm.cmd install --prefix cli --no-audit --no-fund
node cli/kap-ext.mjs validate examples/extensions/fieldguide
node cli/kap-ext.mjs package examples/extensions/fieldguide ./my-templates
```

编辑器不需要安装编译工具。安装自有改版前，请更换清单中的扩展 ID、发布者和版本。详见[说明书模板开发](../../../docs/extensions/tutorial-templates.md)。示例使用项目的 MIT 许可。
