# 扩展开发指南 · EXT API 1.4

[快速入门](../../sdk/README.md) · [八个示例](#八个工程示例) · [API 索引](api.md) · [安装与分发](distribution.md)

## 选择接入方式

| 任务 | 从这里开始 |
| --- | --- |
| 菜单、视图、快捷键和文件导入 | [清单声明](#在扩展菜单中添加子菜单) · [自定义导入器](#只注册导入格式或提供自己的菜单) |
| 画布、刀模、时间轴与事件 | [Hook 与上下文](hooks.md) · [几何与投影](projection.md) |
| 说明书模板、自定义纸张与章节跳转 | [模板与绘图](tutorial-templates.md) · [纸构手册](../../examples/extensions/fieldguide) |
| 随包 EXE、二进制流、进度、取消、系统另存为 | [原生程序与后台任务](native-tools.md) · [KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio) |
| 生产检查、印刷输出、刀线与 MCP | [生产扩展与 MCP](production.md) |

## 应用内插件与权限

扩展的入口、命令和 Hook 在编辑器页面内直接执行，能使用 DOM、Three.js 和浏览器接口。**只安装你信任的插件。** 签名用于核对来源，清单权限约束 SDK 调用，不隔离插件代码。升级时曾获授权的旧脚本会先暂停，请核对发布者后重新启用。曾使用旧版转换器或印刷插件的用户请安装 v1.1.0，新版需要 EXT 1.3，并重新选择印厂文件。

插件代码自行决定是否启用后台线程，管理自己的消息、传输列表和释放过程。主程序不创建插件 Worker。同步死循环会阻塞整个编辑器。启动异常时可用 `KaPluginEditor.exe --safe-mode` 暂停加载。

| 注册点 | 插件职责 | 可运行的独立范例 |
| --- | --- | --- |
| `ctx.exporters.register(id, fn)` | 接收已完成刀缝补偿的 SVG、板幅毫米数与板号，转换并校验后返回 Uint8Array | [CorelDRAW Exporter](https://github.com/Linkangyis/KaPluginCorelDRAW/tree/v1.1.0) |
| `ctx.print.register(id, fn)` | 分阶段读取印刷图块，自行编码并返回每板 TIFF 和每面 PDF | [CMYK 印刷导出](https://github.com/Linkangyis/KaPluginCMYK/tree/v1.1.0) |
| `ctx.hooks.register(name, fn)` | 监听命令、几何、视图、时间轴和生产事件。返回值有 dispose 方法 | [事件指南](hooks.md) |
| `ctx.workbench()` | 取得应用文档、视口的 three、scene、renderer、camera 与 invalidate，以及刀模 SVG 和时间轴元素 | [接口类型](api.md) |

CMYK 与 CorelDRAW 范例均可通过 `KAPLUGIN_HOME` 指向已解压的发行版，用 Node.js 24 执行 `npm ci`、`npm run build` 独立打包。安装和卸载均不要求修改或重新编译编辑器。

[编辑器首页](../../README.md) · [完整 API 清单](api.md) · [Hook 与工作台](hooks.md) · [生产与 MCP](production.md) · [安装与发布](distribution.md) · [清单 Schema](../../sdk/extension.schema.json)

![扩展中心，左侧选择本地扩展，右侧查看命令、权限和日志](../images/extensions.png)

## 安装一个可运行的扩展

启动 v0.2.3，按 **Ctrl+Shift+X** 打开扩展中心。点 **从文件安装**，在便携目录的 `examples/packages/` 选择 `examples.board.kaext`。确认来源和权限。打开工程后从 **零件 → 参数化底板** 执行，按 F 聚焦选中的零件。Ctrl+Z 撤销整个建模阶段。

扩展的“设置”可调整下次创建的默认宽度。“介绍”下方可编辑既有配方的 JSON 并重新生成。板件被手动修改后会先询问，片数不匹配时保留原结构。重建支持同片数的普通板件轮廓、孔与厚度，保留位置、ID、材料和现有连接。请重新预检。

### 管理扩展源

编辑器已预设[官方扩展目录](https://github.com/Linkangyis/KaPluginExtensionRegistry)。需要 [CMYK 印刷导出](../cmyk-export.md) 或 [CorelDRAW Exporter](../cdr-export.md) 时在 **浏览** 页点击 **刷新**。[KaPluginStudio](https://github.com/Linkangyis/KaPluginStudio) 也通过独立仓库发布。安装时请确认来源及所需权限。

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
  "engines": {"kaplugin":"^0.2.3","api":"^1.4.0"},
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

### 在扩展菜单中添加子菜单

编辑 [extension.json](../../examples/extensions/menu/extension.json)。下面的片段放在 `contributes` 下。多条命令使用相同的父级标题时，编辑器会合并这些分支。停用或卸载扩展会移除它的入口。

```json
{
  "commands": [
    { "id": "open", "title": "打开工具窗…" },
    { "id": "reset", "title": "重置计数" }
  ],
  "menus": [
    { "location": "menubar.extensions", "submenu": ["示例工具"], "command": "open" },
    { "location": "menubar.extensions", "submenu": ["示例工具", "计数器"], "command": "reset" }
  ],
  "views": [
    { "id": "welcome", "location": "dialog", "title": "扩展示例", "html": "view.html" }
  ]
}
```

- `location` 选择顶层菜单，`submenu` 按从外到内的顺序填写父级名称，最多八级。省略数组时直接显示命令。末项使用菜单自己的 `title` 或命令标题。
- 菜单需要 `ui.contribute`。用 `when` 控制显示，用 `enablement` 控制可点击状态。两者都可以写 `"project.active && selection.any"`。快捷键在同一插件的 `contributes.keybindings` 中单独声明。
- 自绘窗口还需要 `ui.webview`。在 `activate(ctx)` 内调用 `ctx.commands.register('open', () => ctx.window.showView('welcome'))` 绑定点击操作。插件负责 [HTML、CSS 和脚本](../../examples/extensions/menu/view.html)，宿主管理标题栏、移动与关闭。也可指定 `left`、`right`、`bottom` 或 `tab`。见[窗口通信](hooks.md)。
- 视图设置 `standalone: true` 时，只通过插件声明的菜单或命令打开。可以用 `width` 和 `height` 指定初始尺寸。
- `ctx.commands.register` 不添加菜单。菜单结构只从清单加载。用 TypeScript 生成清单时，可用 `satisfies MenuContribution<'open' | 'reset'>[]` 检查菜单数组。
- 自定义文件格式在 `contributes.importers` 注册，权限为 `files.import`。导入格式不会自动生成菜单。需要手动选文件时，在 `menus` 中声明一个单独的命令，比如 **扩展 → 板件工具 → 导入尺寸…**。插件可在自绘页面中放置文件选择框，也可从命令里选择文件。拖放与菜单可共享同一解析函数。

### 只注册导入格式，或提供自己的菜单

在清单的 `contributes` 里声明导入器后，**文件 → 打开工程**、拖放与 MCP 的 `kap_project_open` 就能按文件后缀找到它。导入器不依赖菜单。下例中的 `pickBoard` 和 `menus` 用于额外提供自定义菜单，如不需要可一并省去。只注册导入格式需 `files.import`，添加菜单需要 `ui.contribute`，下例写入工程还需 `project.read` 和 `project.write`。

```json
{
  "commands": [
    {"id":"parseBoard","title":"解析板件"},
    {"id":"pickBoard","title":"导入尺寸…"}
  ],
  "importers": [{"id":"board","command":"parseBoard","title":"板件尺寸"}],
  "menus": [{"location":"menubar.extensions","submenu":["板件工具"],"command":"pickBoard","when":"project.active"}]
}
```

`id` 是不带点的小写文件后缀。默认工程、SVG 和内置图片格式由编辑器处理。导入和导出分别占用各自的后缀，同一种格式可以同时有导入器与导出器。下例读取包含 `{"width":120,"height":80}` 的 UTF-8 文件。

```ts
ctx.commands.register('pickBoard', async () => {
  const input = ctx.workbench().document.createElement('input')
  input.type = 'file'
  input.accept = '.board'
  const file = await new Promise<File | undefined>((resolve) => {
    input.onchange = () => resolve(input.files?.[0])
    input.oncancel = () => resolve(undefined)
    input.click()
  })
  if (file) await ctx.commands.execute('parseBoard', {name: file.name, text: await file.text()})
})
ctx.commands.register('parseBoard', async ({name, text}) => {
  const {width, height} = JSON.parse(text)
  if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw Error('宽高须为正数')
  const {revision} = ctx.projects.active()
  await ctx.workspace.edit('导入板件', {expectedRevision: revision}, edit => {
    edit.parts.createRectangle({name, width, height})
  })
})
```

### 开发模式与调试

```powershell
node cli/kap-ext.mjs dev my-board
```

默认写到本机扩展开发目录。自定义目录可用第三个参数或 `KA_EXTENSION_DEV` 传入。在 **扩展中心 → 设置 → 开发模式 → 扫描开发目录** 首次确认权限。保存源码后自动打包，宿主按修改时间重载同 ID 且没有新增权限的脚本包。关闭开发进程后安装记录仍保留。原生工具和新增权限要重新确认。

`kap-ext install my-board` 只构建一次并放入开发目录。首次安装仍由用户在界面确认。日志页显示执行次数、最近耗时、活跃任务和最近 100 条插件记录。正常响应时可点 **停止扩展**。桌面版也可关闭编辑器后运行 `KaPluginEditor.exe --safe-mode`。

## 八个工程示例

[官方开发者目录](https://github.com/Linkangyis/KaPluginExtensionRegistry/tree/main/Demo) 提供编译好的签名包。在扩展源列表另起一行加入以下地址，应用后切到「浏览」刷新。演示插件与日常扩展分开维护。

```text
https://raw.githubusercontent.com/Linkangyis/KaPluginExtensionRegistry/main/Demo/index.json
```

| 示例 | 实际入口与验证点 |
| --- | --- |
| [纸构手册](../../examples/extensions/fieldguide) | 工程 → 说明书模板，自绘配色窗、装配图、补充页和可跳转章节 |
| [投影开孔助手](../../examples/extensions/projection/src/index.ts) | 在五舌练习中提供特征选择、定位预设、标注、右键开孔与动态 MCP 查询 |
| [菜单与工具窗](../../examples/extensions/menu/src/index.ts) | 扩展 → 示例工具 → 打开工具窗…，或按 Ctrl+Alt+K。扩展 → 示例工具 → 计数器 → 重置计数。原有零件菜单和右键入口仍可用 |
| [参数化底板](../../examples/extensions/board/src/index.ts) | 新建板件、保存配方、恢复编辑、撤销和重做 |
| [二维绘制](../../examples/extensions/draw/src/index.ts) | 选中已有板件，激活网格工具，拖出矩形，Esc 结束 |
| [三维测距](../../examples/extensions/measure/src/index.ts) | 选择测距工具，在表面点两次查看毫米距离 |
| [生产检查](../../examples/extensions/check/src/index.ts) | 检查最小板厚并往生产包追加片件清单 |
| [AI 统计](../../examples/extensions/mcp/src/index.ts) | 通过 MCP 筛选指定最小板厚并返回数量 |

运行 `npm run ext:examples` 重建示例包。运行 `npm run ext:docs` 从 SDK、贡献清单和事件表生成接口参考。
