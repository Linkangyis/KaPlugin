# 本地工具与文字密度审阅

审阅时间：2026-09-30。参考目录仅做文件读取，没有执行或修改参考工程。浏览器证据来自真实 `http://127.0.0.1:4183/` 页面；本轮没有观察用户其他应用或猜测未提供的屏幕。

## 已确认的核心差别

参考 `assets/editor/desktop-bridge.js:118` 的 `connectionUI` 是专门的“ChatGPT 本地工具”面板：工具数量、STDIO 配置、默认输出位置，以及复制/重连按钮。当前审阅页面的底栏 `#connection-status` 却绑定 `help`，打开整篇“操作说明与 MCP”文章。问题首先是入口职责和内容密度，其次才是颜色。

参考文字规则来自 `assets/editor.css:524` 起的 `.desktop-connection-dialog`；右侧属性和底栏还需遵守文件末尾覆盖层，不能只复制最早的蓝色主题。

| 项目 | 参考规则 | 真实当前页量值 | 建议 |
|---|---|---|---|
| 本地工具宽度 | 540px | 1050px | 专用内容宽度540px，不能跟教程预览共用1050px |
| 内容高度 | 紧凑状态/配置区 | 当前帮助窗约567px | 去掉品牌大标题、四步教程和快捷键文章 |
| 顶部标题 | 13px | 外标题13px/700，内文又有20px/500标题 | 保留一个13px/600窗口标题 |
| 正文 | 12px、1.6行高 | 12px、22.8px即1.9 | 连接说明用12px/19.2px，段间距8–12px |
| 配置块 | Consolas 11px/1.6、padding10 | 12px/normal、padding15，蓝灰背景 | 11px/17.6px、padding10、`#272727`、边线`#494949` |
| 内容内边距 | 16px | output-body20px，再叠help-copy横向10px | 本地工具内容单层16px |
| 底栏入口 | 10px、状态色 | 9px、固定`#b3a17f` | 恢复10px，ready/busy/offline独立状态色 |
| 小按钮 | 11px、padding5px 8px、gap8 | 帮助文章没有复制/重连按钮 | 27px左右高度、11px、8px间距 |

当前属性表单并非全部需要放大：`.field>span` 的10px与参考标签一致；输入值11px也一致。明显偏差是组间层级和累计留白：当前全局h3下方16px，参考最终`.panel-title`下方8px；参考最终`.panel-section`为10px 11px，当前右栏外层有更大的空间叠加。应按“区域标题→字段标签→数值”的三层处理，避免统一把所有文字调成同字号或全加粗。

## P0：当前即可执行

1. 将底栏入口改为 `local-tools`，帮助菜单仍保留教程；不要让状态入口打开整篇文档。
2. 使用专用内容：状态与工具数量同一行；一行连接说明；配置格式与代码块；程序位置/默认导出；底部复制配置和重连。连接中、忙碌或浏览器模式禁止重连；离线时给实际原因。复制反馈就地显示。
3. 为本地工具给共享浮窗设置540px宽、正文16px内边距、标题13px/600。浮窗移动/层级/关闭由已有浮窗管理器处理；专用组件不创建dialog、遮罩或全屏层。
4. 状态须来自真实DesktopBridge，不能只在打开窗口时读取一次。重连调用明确回调并更换失效会话，不重放旧操作；执行中按钮禁用。配置不能包含临时token，必须指向最终`KaPluginUserApp`。

## P1：通用文字细节

- 普通表单/工具窗：标题13px/600、正文12px/1.6、字段标签10–11px、值11–12px。仅真正的报告页或教程预览允许18–20px内容标题。
- 主文字使用中性`#d6d6d6`到`#e4e4e4`，普通说明`#b8b8b8`到`#c0c0c0`，辅助信息`#969696`到`#a0a0a0`。减少把配置文字和所有按钮染成蓝色的做法。
- 相邻字段保持4–5px标签/控件间距，字段列间距8–10px，分组标题下8px；组间14–16px。不要同时叠加标题margin、form-grid gap和field margin得到过疏布局。
- 属性栏数值保持等宽数字，长路径可换行，配置代码可水平滚动且可选中。底栏10px已足够紧凑，不再降至8–9px。
- 菜单、浮窗移动和遮罩由其他代理处理。本审阅不建议恢复参考旧版模态遮罩；用户本轮明确要求浮窗不能挡住工作区，优先遵守此要求。

## 已提供的局部实现

文件：`src/editor/local-tools-panel.ts`、`src/editor/local-tools-panel.css`。

```ts
const panel = createLocalToolsPanel({
  state: {
    mode: 'desktop',
    connection: 'ready', // connecting | ready | busy | offline
    toolCount: 93,
    executablePath: 'D:/XListCom/KaPluginUserApp/KaPluginEditor.exe',
    exportDir: '本机主机返回的默认目录',
    detail: '',
  },
  onReconnect: () => desktopBridge.reconnect(),
});
showOutput('ChatGPT 本地工具', panel.element); // 外层540px，正文padding16
// 状态改变：panel.update(newState)
// 内容被替换或窗口关闭：panel.dispose()
```

另导出 `LOCAL_TOOLS_DIALOG_WIDTH=540` 和 `localToolsConfiguration()`。组件支持Codex TOML/通用JSON切换；复制失败时选中配置并提示Ctrl+C；浏览器模式提供桌面启动指引和最终路径配置。只提供内容节点，不改main、全局CSS、菜单或浮窗外壳。

验证：TypeScript检查通过；在浏览器真实渲染组件，确认复制回调、重连回调、offline/ready切换、busy禁用重连、browser禁用重连和JSON配置切换。实际计算样式为正文12px/19.2px、配置11px/17.6px/padding10、小按钮11px。

## 截图证据

当前页面底栏打开帮助文章的原始状态：

![修复前本地工具入口](D:/XListCom/KaPluginEditor/tmp/ui-fidelity/local-tools-before.png)

专用组件的真实浏览器预览（测试外壳，不冒充已经接入的产品页面）：

![本地工具专用组件](D:/XListCom/KaPluginEditor/tmp/ui-fidelity/local-tools-component.png)

主线程已完成产品接入，本轮从实际编辑器底栏再次打开并实测：宽540px、高约392.5px、正文padding16、12px/19.2px、配置11px/17.6px、底栏10px；`dialog.matches(':modal')` 为false，工作区没有遮罩或模糊。实际点击“复制配置”显示“已复制”。浏览器模式的“重新连接”正确禁用。审阅还修正了浏览器模式误显示“正在连接…”的小问题。

![已接入产品的专用浮窗](D:/XListCom/KaPluginEditor/tmp/ui-fidelity/local-tools-integrated.png)

![已接入浮窗文字细节](D:/XListCom/KaPluginEditor/tmp/ui-fidelity/local-tools-integrated-detail.png)

## 最新关闭确认

主线程将关闭改为独立`.save-confirmation`浮窗，直接显示save/discard/cancel三按钮。native退出文字为“保存全部并退出 / 不保存文件并退出 / 继续编辑”，保存期间禁用按钮，失败或保存路径选择取消后继续保留窗口。标题13px/600、正文12px/1.6，避免下拉框再“确定”的冗余步骤。`scripts/native-ui-check.mjs`已使用真实三按钮完成最终UserApp原生回归，11项全部通过；继续编辑保持窗口，明确discard后退出0，重开跨端口恢复一致。最新原生关闭截图位于`tmp/native-ui/2026-09-29T16-46-16-146Z-230095/02-native-close-confirmation.png`。
