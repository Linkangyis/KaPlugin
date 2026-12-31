# 说明书模板开发 · EXT API 1.4

模板放在普通 `.kaext` 插件里。插件声明自己提供哪些版式，作者在工程里选择一个，编辑器负责工程保存、三维图像和最终文件。参见[完整示例](../../examples/extensions/fieldguide)和 [SDK 类型](../../sdk/index.d.ts)。

## 先体验

1. 用 0.2.3 或更高的兼容版本打开 **文件 → 样例 → 插接小屋**。在 **扩展中心 → 从文件安装** 选择 `examples/packages/examples.fieldguide.kaext`，核对来源与权限后安装。
2. 打开右侧 **工程 → 装配说明书** 或 **应用配置 → 当前工程 → 说明书**。模板选「纸构手册」，在同一行的「纸张规格」选择 A4 竖版、180 × 180 mm 方形手册或 240 × 160 mm 横向折页。再按需修改封面标题、每页步数、背面图和主题色。「更多参数」打开示例的自绘配色窗。
3. **预览说明书** 使用当前模板草稿，不写文件。确认后点 **应用设置** 或 **应用**，再保存工程。当前工程可撤销和重做。新建、切换工程不会继承其他工程的模板。
4. 用 **导出 → 装配教程** 导出 PDF 或 HTML。单独导出格式、DPI 和是否包含模块页沿用 **应用配置 → 用户 → 生产包与教程**。生产 ZIP 勾选包含说明书时同时输出 `tutorial/assembly.pdf` 和 `tutorial/assembly.html`，并在 `manifest.json` 的 `tutorial` 记录模板 ID、提供者、版本、参数、纸张、DPI 和页数。
5. 缺少模板时工程仍可打开，保留引用和参数。恢复插件或选择内置模板后再生成。明确不包含说明书的生产包不依赖主模板。不要根据模板图解直接下刀，请使用工程的生产刀线。

## 声明可选版式

每个模板只能在清单中声明一次。一个插件可以提供多个。需要 `project.read` 读取装配资料和 `production.write` 生成说明书。不要安装不可信来源的脚本。最小清单可写成下面这样。

```json
{
  "id": "studio.cards",
  "name": "逐步装配卡",
  "publisher": "Studio",
  "version": "1.0.0",
  "engines": {"kaplugin":"^0.2.3","api":"^1.4.0"},
  "main": "dist/extension.js",
  "permissions": ["project.read", "production.write"],
  "contributes": {
    "tutorialTemplates": [{
      "id":"cards", "title":"逐步装配卡",
      "papers":[
        {"id":"a4","title":"A4 竖版","widthMm":210,"heightMm":297},
        {"id":"square","title":"方形卡册","widthMm":180,"heightMm":180},
        {"id":"wide","title":"横向折页","widthMm":240,"heightMm":160}
      ],
      "parameters":[{"id":"color","type":"color","title":"标题颜色","default":"#155270"}]
    }]
  }
}
```

清单使用插件内 ID。工程记录完整 ID，例如 `studio.cards:cards`。内置模板的 ID 为 `builtin`，旧工程未填写时使用它。只在 `activate` 中为清单里的 ID 绑定绘制函数。没有声明、重复注册、缺少实现或未输出任何页都会报错。

### 声明模板支持的尺寸

每个模板都要在 `papers` 中列出至少一种实际支持的规格。**第一项为默认规格**。宽高是成品毫米数，允许正小数及非标准比例，例如宽 211.5、高 132.25。方向由宽高次序确定。若同一纸张能横排也能竖排，声明两个不同 ID，各自填写最终宽高。

- `id` 在本模板内唯一。以英文字母开头，后续可用字母、数字、点、下划线和短横线，最多 81 个字符。请长期保留相同 ID 的物理含义，改尺寸时使用新 ID。
- 编辑器仅列出当前模板的纸张。单一规格只读。工程保存 `templateId`、`paperId` 与参数，不保存可覆盖模板的尺寸。选中的 ID 已移除时，用户需重新选择才能预览或导出。
- 每次排版都读取 `book.paperId` 和实际页面宽高。插件决定栏数、边距、分页和页内跳转。宿主不会把一张固定版面缩放到另一种纸上。请只声明已验证过的规格。
- 逻辑尺寸为毫米乘 6，栅格像素为毫米除以 25.4 再乘 DPI 并四舍五入。大幅面可降低导出 DPI。超过画布能力会提示调整，不能静默裁掉内容。MCP 的内嵌缩略图可单独降低预览清晰度，返回实际 DPI。

```ts
import { defineExtension } from '@kaplugin/sdk'

export default defineExtension({
  activate(ctx) {
    ctx.tutorial.register('cards', async book => {
      const {width, height, steps} = book
      const cover = book.newPage(book.project.name)
      book.wrapText(cover, book.project.name, 75, 150, width-150, 48, 3, String(book.parameters.color))
      await book.drawImage(cover, 'overview:front', 75, 350, width-150, height-510)
      for (const [index, step] of steps.entries()) {
        book.signal.throwIfAborted()
        const c = book.newPage(step.name)
        book.wrapText(c, (index+1)+'  '+step.name, 75, 145, width-150, 44, 2, String(book.parameters.color))
        await book.drawImage(c, 'step:'+step.id, 75, 300, width-150, height-750)
        book.wrapText(c, step.notes, 75, height-370, width-150, 28, 7)
        book.progress((index+1)/steps.length, step.name)
      }
    })
  }
})
```

绘制函数在应用内执行，可直接用 Canvas 2D。无需导入主程序模块，无需单独的线程或 IPC。请等待异步绘制完成再开始下一页。上面的例子只演示排版，长说明和多页列表可参照「纸构手册」。

## 绘制与页面

| 属性或方法 | 约定 |
| --- | --- |
| `newPage(title)` | 新建白底画布，返回 2D 上下文。开始新页时上一页会编码并释放。最后一页由宿主完成。 |
| `width, height, widthMm, heightMm, dpi, pageNumber` | 画布逻辑坐标每毫米 6 个单位，左上原点，Y 向下。页码从 1 起。页面宽高来自所选清单项。不要改 canvas 尺寸。 |
| `paperId, paper` | 当前纸张 ID 和只读的 `{id, title, widthMm, heightMm}`。 |
| `project, groups, rows, steps` | 工程导出快照、非空模块、按每组九件拆分的索引行和装配步骤。隐藏件包含在内。无步骤则按模块生成示意，实际编写的步骤在 `project.steps`。 |
| `drawImage(c, keyOrUrl, x, y, w, h)` | 等比放入指定区域。可用 `overview:front`、`overview:back`、`row.imageKey`、`step:步骤ID` 或图片 data URL。禁用模块页时 rows 为空。 |
| `drawPart(c, part, x, y, w, h)` | 按原始板件外轮廓和孔洞绘制二维缩略图与板号。原始几何在 `project.parts`，可按需自行绘制。 |
| `wrapText(c, text, x, y, w, font?, lines?, color?)` | 中文换行并返回绘制高度。限制行数时可能显示省略号，请保留完整说明附页。 |
| `snapshot(options)` | 按 partIds、camera、view、focusBounds 等生成自定义视角 PNG data URL，支持局部放大。 |
| `assembly(partIds, {width,height,stepId,camera})` | 在真实装配位置生成带箭头、编号及承接位置的图解，宽高为像素。 |
| `connectionPlan(partIds, stepId)` | 取得移动件、承接件、局部连接锚点和世界位移，也可传入 snapshot 的 tutorial。 |
| `artwork(partId, side, maxPixels)` | 读取按轮廓裁切的 front / back 印刷预览 PNG。 |
| `linkToPage(target, label, x, y, w, h)` | 给当前页的指定矩形加内部链接，HTML 与 PDF 共用，允许指向后续页。图形由插件绘制。 |
| `progress(0到1, message), signal` | 报告进度并响应取消。所有资源在绘制回调结束前使用。 |

页面以同一份像素内容写入 PDF 和离线 HTML。离线 HTML 通过页内链接交互，不嵌入第三方脚本。旧 `tutorial` 的 `type: "template"` 仍可作为单独选择的标题和标注模板，`page` 补充页和附加文件继续独立执行。

## 参数与自绘配置

参数可用 `text`、`number`、`boolean`、`color`、`select`。字段声明 `id`、`title`、`type` 和同类型的 `default`，可附 `description`。数字支持 min、max。颜色使用六位十六进制。下拉声明 `choices: [{value, title}]`，默认值必须属于选项。支持的字段会由编辑器自动生成控件。

需要自绘时，额外申请 `ui.contribute` 与 `ui.webview`。在 `contributes.views` 中声明带 html 的 dialog，通过模板 `settingsView` 指向它。仅从对应模板的「更多参数」启动，页面在 `kap.connect` 消息中取得 `event.data.tutorial`、`event.data.paper`（当前纸张对象）、`event.data.projectId` 和 `event.ports[0]`。使用端口发送 `{type:"kap.tutorial.apply", parameters:{...}}` 提交完整参数草稿。原设置窗口里的「应用」才会写入工程。过期窗口或非法输入通过 `kap.tutorial.error` 返回错误。参考 [palette.html](../../examples/extensions/fieldguide/palette.html)。

## 生命周期与 MCP

- `onDidChangeTutorialTemplate` 包括模板或参数修改、撤销和重做。返回工程 ID、版本、前后模板 ID、纸张 ID（工程中显式保存时）和操作。
- `onWillRenderTutorial` 含工程 ID、版本、模板 ID、paperId、widthMm、heightMm 和 destination，取 preview、standalone 或 production。可按通用 Hook 约定返回取消请求。
- `onDidRenderTutorialPage` 在排版完成后按顺序发出，含页码、页标题及总页数。不会在插件的绘制回调里重入该插件。
- `onDidRenderTutorial` 表示绘制完成。文件写入结果见导出命令。失败与取消触发 `onDidFailTutorial`。订阅说明书事件需要 project.read。

从 `kap_tutorial_templates` 查询已安装版式。读取 `templates[].papers` 和当前解析出的 `paper`。`paper` 为空且 `available` 为假时，请重新选择或启用模板。先用 `kap_preview_tutorial` 试排，再按工程版本写入。下列命令中的工程 ID 和版本需用实际值替换。

```json
[
  {"name":"kap_tutorial_templates","arguments":{"projectId":"P","includeUnavailable":true}},
  {"name":"kap_preview_tutorial","arguments":{"projectId":"P","page":1,"tutorial":{"templateId":"examples.fieldguide:handbook","paperId":"wide","parameters":{"density":"2"}}}},
  {"name":"kap_settings_update","arguments":{"projectId":"P","expectedRevision":8,"changes":{"tutorial":{"templateId":"examples.fieldguide:handbook","paperId":"wide","parameters":{"density":"2"}}}}},
  {"name":"kap_export_tutorial","arguments":{"projectId":"P","expectedRevision":9,"format":"pdf"}}
]
```

`changes.tutorial` 整体替换，省略参数用默认值，省略 `paperId` 使用该模板的第一项。工程设置和临时预览都只接受该模板列出的 `paperId`。传 `{"templateId":"builtin"}` 恢复内置版式。预览和单独导出允许临时覆盖，生产包只使用工程保存的选择。缺失或停用时返回 `TUTORIAL_TEMPLATE_UNAVAILABLE`，纸张已移除或不属于该模板时返回 `TUTORIAL_PAPER_UNAVAILABLE`，参数错误为 `INVALID_TUTORIAL_PARAMETERS`。扩展绘制出错时终止导出并报告模板，不会悄悄换成其他模板。
