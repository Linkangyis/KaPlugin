# 扩展开发指南 · EXT API 1.2

**0.2.1 新增**　[事件注册与工作台上下文](hooks.md)支持按需监听刀模、画布、时间轴、历史和生产流程。[印刷扩展接口](production.md)提供 ICC 和自定义像素回调两种模式。[投影与几何开发指南](projection.md)覆盖 21 个投影事件、6 个界面挂载位置、5 类提供程序、三维拾取及双画布绘制。

[编辑器首页](../../README.md) · [完整 API 清单](api.md) · [Hook 与工作台](hooks.md) · [生产与 MCP](production.md) · [安装与发布](distribution.md) · [清单 Schema](../../sdk/extension.schema.json)

![扩展中心，左侧选择本地扩展，右侧查看命令、权限和日志](../images/extensions.png)

## 安装一个可运行的扩展

启动 v0.2.1，按 **Ctrl+Shift+X** 打开扩展中心。点 **从文件安装**，在便携目录的 `examples/packages/` 选择 `examples.board.kaext`。确认来源和权限。打开工程后从 **零件 → 参数化底板** 执行，按 F 聚焦选中的零件。Ctrl+Z 撤销整个建模阶段。

扩展的“设置”可调整下次创建的默认宽度。“介绍”下方可编辑既有配方的 JSON 并重新生成。板件被手动修改后会先询问，片数不匹配时保留原结构。重建支持同片数的普通板件轮廓、孔与厚度，保留位置、ID、材料和现有连接。请重新预检。

### 管理扩展源

编辑器已预设[官方扩展目录](https://github.com/Linkangyis/KaPluginExtensionRegistry)。需要 [CMYK 印刷导出](../cmyk-export.md) 或 [CorelDRAW Exporter](../cdr-export.md) 时在 **浏览** 页点击 **刷新**。该扩展独立发布，需用户授权。

在 **扩展中心 → 设置**，从左侧选择 **扩展源**。修改地址后点 **应用**，再切换到 **浏览** 刷新目录。开发模式、安全模式和工程必检项都可以从左侧进入。

![扩展中心设置，左侧选择分类，底部应用修改](../images/extension-settings.png)

## 从零建立插件

开发环境使用 Node.js 24。下面命令在 Git 源码目录运行，首次需安装开发依赖。便携版另附完整源码压缩包。使用者只安装编译后的扩展，无需安装 Node.js。

```powershell
npm ci
node cli/kap-ext.mjs create my-board
node cli/kap-ext.mjs validate my-board
node cli/kap-ext.mjs test my-board
node cli/kap-ext.mjs package my-board tmp/my-build
```

从文件安装 `tmp/my-build/local.my-board.kaext`。点击 **扩展 → Hello my-board** 验证。再次打包请指定新目录，已有文件默认保留。可在仓库根目录执行 `npm link ./cli`，之后使用 `kap-ext` 替代 `node cli/kap-ext.mjs`。

```text
my-board/
  extension.json           清单和权限
  package.json             TypeScript 类型依赖
  src/index.ts             激活与命令处理
  test/*.test.mjs          可选的 Node 测试
  view.html                可选的独立页面
```

### 写一个菜单命令

把项目清单替换成下面的内容。ID 由发布者和插件名组成，只使用小写字母、数字与连字符。建议在编辑器中给 `extension.json` 关联随包的 Schema。

```json
{
  "id": "local.my-board",
  "name": "标准板工具",
  "version": "1.0.0",
  "publisher": "local",
  "license": "MIT",
  "engines": {"kaplugin":"^0.2.0","api":"^1.0.0"},
  "main": "dist/extension.js",
  "permissions": ["project.read","project.write","ui.contribute"],
  "activationEvents": ["onCommand:build"],
  "contributes": {
    "commands": [{"id":"build","title":"创建底板"}],
    "menus": [
      {"location":"menubar.parts","command":"build","submenu":["标准板"],"when":"project.active"},
      {"location":"context.viewport3d","command":"build","enablement":"!editor.busy"}
    ],
    "keybindings": [{"key":"Ctrl+Alt+B","command":"build","when":"project.active"}]
  }
}
```

在 `src/index.ts` 注册与清单同名的命令。

```ts
import {defineExtension} from '@kaplugin/sdk'

export default defineExtension({
  activate(ctx) {
    ctx.commands.register('build', async (args = {}) => {
      const p = ctx.projects.active()
      const width = Number(args.width ?? 120)
      await ctx.workspace.edit('创建底板', {
        expectedRevision: p.revision, parameters: {width}
      }, edit => {
        edit.parts.createRectangle({name:'标准底板',width,height:80,thickness:3})
      })
      return {width}
    })
    ctx.selection.onDidChange(e => ctx.log.info(e.partIds.join(', ')))
  },
  deactivate() {}
})
```

命令开始时读取当前工程快照。每个回调只允许一次原子编辑。实际提交发生在回调成功返回之后，ID、锁定、版本和引用由编辑器检查。需要多阶段的设计应明确拆成多个命令。新建位置与尺寸以毫米计，旋转采用 XYZ 角度。工程所有写入都应使用快照的 revision。

### 开发模式与调试

```powershell
node cli/kap-ext.mjs dev my-board
```

默认写到本机扩展开发目录。自定义目录可用第三个参数或 `KA_EXTENSION_DEV` 传入。在 **扩展中心 → 设置 → 开发模式 → 扫描开发目录** 首次确认权限。保存源码后自动打包，宿主按修改时间重载同 ID 且没有新增权限的脚本包。关闭开发进程后安装记录仍保留。原生工具和新增权限要重新确认。

`kap-ext install my-board` 只构建一次并放入开发目录。首次安装仍由用户在界面确认。日志页显示执行次数、最近耗时、活跃任务和最近 100 条插件记录。发生死循环可点 **强制停止**，再重新加载。桌面版也可关闭编辑器后运行 `KaPluginEditor.exe --safe-mode`。

### 七个工程示例

| 示例 | 实际入口与验证点 |
| --- | --- |
| [投影开孔助手](../../examples/extensions/projection/src/index.ts) | 在五舌练习中提供特征选择、定位预设、标注、右键开孔与动态 MCP 查询 |
| [菜单与工具窗](../../examples/extensions/menu/src/index.ts) | 零件 → 示例工具 → 工作区，Ctrl+Alt+K，独立页面点击后状态栏更新 |
| [参数化底板](../../examples/extensions/board/src/index.ts) | 新建板件、保存配方、恢复编辑、撤销和重做 |
| [二维绘制](../../examples/extensions/draw/src/index.ts) | 选中已有板件，激活网格工具，拖出矩形，Esc 结束 |
| [三维测距](../../examples/extensions/measure/src/index.ts) | 选择测距工具，在表面点两次查看毫米距离 |
| [生产检查](../../examples/extensions/check/src/index.ts) | 检查最小板厚并往生产包追加片件清单 |
| [AI 统计](../../examples/extensions/mcp/src/index.ts) | 通过 MCP 筛选指定最小板厚并返回数量 |

运行 `npm run ext:examples` 重建示例包。运行 `npm run ext:docs` 从 SDK、贡献清单和事件表生成接口参考。
