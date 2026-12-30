# 编辑器组件库

[开发与发布](development.md) · [用户指南](user-guide.md)

新增界面时，先看 [src/ui](../src/ui) 和已经使用它的窗口。相同的交互尽量共用。专用视口、刀模绘制、材质选择等功能保留在自己的模块。不要为了一处差异给所有弹窗增加开关。

## 选择组件

| 场景 | 组件 | 可参考的实现 |
| --- | --- | --- |
| 输入框、下拉框、多行文字、向量、读取表单 | [fields.ts](../src/ui/fields.ts) | [属性面板](../src/editor/property-panels.ts)、[图片导出](../src/editor/image-export-dialog.ts) |
| DOM 元素、按钮、图标与无障碍名称 | [controls.ts](../src/ui/controls.ts) | [设置](../src/editor/settings-window.ts)、[扩展中心](../src/extensions/center.ts) |
| 短表单、回车确认、取消返回空值 | [form-dialog.ts](../src/ui/form-dialog.ts) | [主界面中的 ask](../src/main.ts) |
| 结果、报告、可复用预览 | [output-dialog.ts](../src/ui/output-dialog.ts) | 主界面的 showOutput、扩展中心和本地工具 |
| 带实时预览或草稿的临时窗口 | [dialog.ts](../src/ui/dialog.ts) 的 inspectorDialog | [齿轮](../src/editor/mechanics-panel.ts)、[传动扩展](../src/editor/g2-mechanics-panel.ts) |
| 自定义布局、异步保存、需要阻止取消 | dialogElement、mountDialog | [保存确认](../src/editor/save-confirmation.ts)、[插舌与开槽](../src/projection/panel.ts) |

## 在编辑器中使用

常规输入优先用现有的 `ask`。它复用一个拖动位置，检查提交时的工程和版本，并在用户取消时返回 `null`。更新使用编辑器原有命令。保留现有的 `name`、`data-action`、快捷键和焦点顺序，避免影响委托事件与表单读取。

```ts
import { field, select } from './ui/fields'

const fields = [
  field('宽度 mm', 'width', 20, 'number', 'min="0.1" step="0.1" required'),
  select('承接面', 'face', 'front', [['front', '正面'], ['back', '背面']]),
]
const result = await ask('设置槽位', '<div class="form-grid">' + fields.join('') + '</div>')
if (result) {
  const width = Number(result.width)
  // 检查业务参数后，交给当前工程的命令处理函数。
}
```

`field` 的附加属性和组件的 HTML 内容只接收开发者控制的模板。来自工程、扩展或用户的数据通过 `textContent`、字段参数或 `escapeHtml` 传入。使用 `actionButton` 绑定现有的 `data-action` 分发器。普通的 DOM 按钮可用 `button` 和 `iconButton`。

## 带预览的窗口

```ts
import { dialogHeader, inspectorDialog } from '../ui/dialog'
import { field } from '../ui/fields'

function openPreview(redraw: () => void, release: () => void) {
  const panel = inspectorDialog({
    className: 'mechanics-dialog',
    html: [
      dialogHeader('尺寸试装'),
      '<div class="mc-dialog-body">',
      field('直径 mm', 'diameter', 12),
      '<button type="button" data-close>关闭</button></div>',
    ].join(''),
    onDispose: release,
  })
  panel.element.addEventListener('input', redraw, { signal: panel.signal })
  panel.show()
  return panel
}
```

- 短消息用 `mode: 'message'`。独立窗口不显示最大化和最小化。复杂的保存流程用 `mountDialog` 的 `onCancel` 控制何时接受取消。
- 浏览器浮窗通过 `floating-dialogs.ts` 保留无蒙层、拖动、层级和 Esc 行为。Windows 通过 `native-panels.ts` 将原始元素移入子窗口。显示之后，从 `element.ownerDocument` 获取对应文档。
- 完成或取消后调用 `close()` 或 `dispose()`。观察器、定时器、对象 URL 和 Three.js 资源由拥有它们的模块负责释放。异步预览返回后先检查窗口是否仍打开、版本是否匹配。

## 复核界面

先运行 `npm run build`，再运行 `npm run test:dialogs`。测试使用独立的 Edge 会话，输出写入 `tmp`。

精确对比需要同一台电脑、同一浏览器版本和字号环境。先用修改前的静态包生成基线，再与本次构建比较。替换命令中的 `old-static` 为实际目录。

```powershell
node scripts/check-dialog-parity.mjs old-static tmp/before
node scripts/check-dialog-parity.mjs dist tmp/after tmp/before
```

脚本核对弹窗截图、初始焦点、控件位置及状态，并对照右侧面板内容。截图时隐藏弹窗外的主画布，以免边缘混入变化的背景像素。弹窗内部的三维图和控件保持可见。系统标题栏、独立窗口和原生保存操作还需用 Windows 桌面包验证。
