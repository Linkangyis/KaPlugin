# Hook、视图与数据

[开发指南](README.md) · [全部事件和位置](api.md) · [领域命令参数](../mcp-tool-index.md)

## 注册、注销和上下文

EXT 1.4 提供 107 个事件，包括[说明书生命周期](tutorial-templates.md#生命周期与-mcp)。使用本版新增接口时，声明 `engines.kaplugin: "^0.2.3"` 和 `engines.api: "^1.4.0"`。下例在 `activate(ctx)` 中注册，并允许稍后从清单中声明的命令关闭监听。监听时间轴的扩展可以把 `onDidScrub` 放进 `activationEvents`，申请 `project.read` 以取得上下文。调用 `ctx.hooks.on` 和 `ctx.hooks.register` 效果相同。

```ts
const scrub = ctx.hooks.register('onDidScrub', ({ mode, time }) => {
  const { projectId, selection, die } = ctx.hooks.context();
  ctx.log.info(JSON.stringify({ projectId, selection, die, mode, time }));
});
ctx.commands.register('stopScrub', () => scrub.dispose());
ctx.hooks.register('onWillCommit', ({ commands }) => {
  const draft = ctx.projects.active();
  if (draft.parts.some(p => !p.name.trim())) {
    return { cancel: true, message: '请命名所有板件后再提交 ' + commands.join(', ') };
  }
}, 20);
```

- `ctx.hooks.context()` 每次从应用读取当前工作台状态，含选择集、可见时间、视图、刀模和面板。需要 project.read。事件参数描述触发时刻，异步等待后请重新读取实时状态。
- `ctx.selection.get()`、`ctx.projects.active()` 在画布、时间轴等高频事件里也可用。提交前的 active() 提供草稿，导出和预检回调提供任务所属工程。读取工程请按只读使用，修改走 workspace.edit 和版本校验。跨工程任务不要假设前台仍是导出的工程。
- 在 activate 内注册回调。把 DOM 事件的清理器放入 ctx.subscriptions 或使用 ctx.signal。在 deactivate 里清理动画和插件自建的线程。调用 ctx.workbench() 需要 ui.contribute。插件可以直接调用页面接口，权限声明无法限制同一页面内的任意脚本。
- 新插件建议使用 moduleFormat 为 esm 的单文件入口，兼容旧 CommonJS 包。热重载或禁用会注销命令和监听。回调在同一插件内按顺序处理，鼠标移动等界面事件可能按动画帧采样。

### 工作台与输出事件

| 事件 | 触发点和数据 |
| --- | --- |
| `onWillCommit` | 常规项目编辑、批处理或分阶段写入即将提交时调用一次。commands 是命令名列表，项目数据是未提交草稿。返回取消会整批回滚。撤销、重做与文件打开另走各自事件。不会重入正在等待自身写入的插件 |
| `onDidChangeHistory` | 已提交、撤销或重做，含 operation、label、previousRevision 与 revision |
| `onDidChangeParts / Folders / Modules / Joints / Materials / Assets / Steps / Cameras / Stocks` | 各集合提交后的 added、updated、removed ID 数组。斜杠后的名称均接在 onDidChange 后 |
| `onDidChangeContours / Textures` | 受影响的 partIds、删除项以及纹理相关的 materialIds |
| `onDidChangeProjectSettings / Layout / PhysicsSettings / ProductionSettings / MechanismData` | 对应领域数据发生改变，带工程和事务标识 |
| `onDidPointer2D / onDidPointer3D / onDidWheel2D / onDidWheel3D` | 被动观察，不抢占原有工具。type、view、screen、按键、修饰键、滚轮 delta 及命中信息。空白处可能无命中 |
| `onDidChangeCamera / onDidChangeDieView / onDidChangeDieDraft` | 摄像机、刀模视区、绘制草稿 |
| `onDidStartVertexDrag / onDidDragVertex / onDidEndVertexDrag` | 轮廓顶点拖动。中间位置不代表已写入工程 |
| `onDidChangeTimelineMode / onDidChangePlayback / onDidChangeAssemblyStep / onDidChangeMechanismTime` | 时间轴模式、装配播放状态、当前装配步骤、机构读数。装配时钟仍可用 onDidChangeTime |
| `onDidStartScrub / onDidScrub / onDidEndScrub` | 装配或机构时间条。mode、time、min、max、trigger。单位为秒 |
| `onDidClickTimelineMarker` | 点击扩展时间标记 |
| `onDidChangeWorkspace / onDidChangePanel / onDidChangeToolMode` | 工作区上下文、左右侧面板、当前工具 |
| `onDidOpenDialog / onDidCloseDialog / onDidFailCommand / onDidChangeOutputProgress` | 弹窗生命周期、命令异常与输出进度 |
| [13 个印刷事件](production.md#印刷生命周期) | 配置、板材、正反面、拼板、图块、归档与错误 |

实际可运行的测试见 [事件和灰度导出样例](../../scripts/test-extension-events.mjs)。在工程根目录构建后运行 `npm run test:extensions` 验证。完整名称与权限见 [API 参考](api.md)。

## 投影工具与共用几何

从 EXT 1.1 起，使用 [投影与几何开发指南](projection.md) 中的接口在任意工具内完成局部与世界坐标转换、全板剖切、连续装入碰撞检测，或自定义投影窗口的工具与标注。接口清单、数据类型和权限见 [API 参考](api.md)。

## 生命周期

加载时先解析清单、兼容范围和依赖。启用后可见菜单，首次调用命令或匹配激活事件才载入模块。脚本在编辑器页面直接执行。入口导出 `activate(ctx)` 与可选 `deactivate()`。注册函数返回可注销对象，停用时自动释放。命令和 Hook 在单个插件内串行执行。

`activationEvents` 可列出事件名，例如 `onDidStart` 和 `onDidChangeSelection`。命令、检查、视图、导出和 MCP 请求本身就会激活插件。仅监听事件的扩展需在清单列出激活事件，避免休眠期间漏过第一次通知。

```ts
ctx.hooks.on('onWillSaveProject', e => {
  if (!ctx.projects.active().name.trim()) {
    return {cancel:true, message:'请先填写工程名称'}
  }
}, 20)
ctx.hooks.on('onDidChangeSelection', e => {
  ctx.window.status('count', '已选 '+e.partIds.length+' 片')
})
```

插件按 ID 稳定执行，同一插件的监听器按优先级从高到低执行，同分保留注册顺序。回调只读。普通操作前返回 false 或带 cancel 的对象可否决。生产、物理和导出采用独立门禁，不能通过普通监听器改写检查结果。回调异常记录在插件日志中，必检失败另行拦截。

| 事件 | 数据与时机 |
| --- | --- |
| onDidStart、onDidChangeExtensions | 宿主就绪、插件配置改变，后者提供 generation |
| onWillCommand、onDidCommand | 公共操作前后，command、projectId、revision。播放时钟和拖动采样使用专门的事件 |
| onWillOpenProject、onDidOpenProject | 新建、导入、打开文件、载入样例，文件入口提供 fileName 或工程 ID |
| onWillSaveProject、onDidSaveProject | 保存工程包前后，取消系统选址不会发送成功事件 |
| onWillCloseProject、onDidCloseProject | 单个工程关闭前后。系统进程退出另走宿主清理 |
| onDidSwitchProject、onDidChangeProject | 活动 ID、提交后的 revision。使用 ctx.projects.active() 查询最新数据 |
| onDidChangeSelection、onDidChangeView、onDidChangeTime | partIds、当前视图、装配时钟数据 |
| onDidChangeMechanism、onDidChangeTool | 机构编辑命令，活动画布工具 |
| onWillPhysics、onDidPhysics | 计算前和模拟结果。机构检查可读 mechanismPhysics |
| onWillPreflight、onDidPreflight | 生产检查前及 valid、checks、diagnostics |
| onWillExport、onDidExport | 开始导出、成功写出。生产导出提供 cutting 记录 |
| onDidChangeConfiguration、onDidReceiveMessage | 设置键名、自定义页面消息的 view 与 value |

## 菜单与工作台

`menus` 使用 command 引用已声明的命令。可通过 submenu 指定多级主菜单路径。before 与 after 指向同层编辑器动作，例如 `connect-pair`。group、order 和插件 ID 决定新增项顺序。右键快捷操作显示命令路径，获得当前目标和坐标。工具栏支持 box、blocks、pen、ruler、shapes、export、settings、plus 图标。

上下文条件支持 !、&&、||、括号和字符串比较。when 决定是否显示，enablement 决定是否可用，checked 显示勾选。使用 project.active、project.hasLayout、selection.any、selection.count、view.mode、editor.busy、mechanism.active 和 platform.desktop。快捷键在文本输入框内让给输入操作，同一组合键出现多个候选时提示冲突。

| 贡献 | 用法 |
| --- | --- |
| commands、keybindings | 命令 ID 与 title，键盘组合写成 Ctrl+Alt+B。Ctrl+Shift+P 打开命令面板 |
| views | location 可为 left、right、bottom、tab、dialog。command 回执作为文本或 JSON 展示，html 使用页面内嵌视图 |
| configuration | 每项提供 id、title、type、default。支持 string、boolean、number |
| templates、materials、mechanisms | 分别挂入样例、资源、机构菜单。用 edit.run 提交真实板件或材质 |
| stocks、layout | 生产菜单下的板材预设和扩展拼板。已有板材用 stock_update，手动拼板须检查边距和分板 ID |
| timeline | 声明 id、title、command。只读命令收到 duration 秒并返回 `[{time:1.5,label:"检查轴孔"}]`，点击标记定位时间 |
| canvas2D、viewport3D | 在工具栏注册左键工具。右键保留给平移，Esc 注销当前手势 |
| validators、exporters、productionPackage、tutorial | 见[生产接口](production.md) |

## 选择、装配和预览

用 `ctx.selection.get()` 读取已选 ID 数组。用 `ctx.selection.set(ids)` 请求改选，需要 selection.write。工程数据不含图片 dataUrl。只在需要时读取，避免在每次鼠标移动时复制全部资源。

二维工具收到 type、point、snapped、partId 和组合键，局部 Y 轴向上。三维工具收到世界坐标射线 origin、direction，命中时额外提供 point 和 partId。使用 `ctx.canvas.draw([{points:[[0,0],[20,10]],color:'#63bffa'}])` 添加线段。用 radius 绘制点，用 text 标注。三维点传三元数组。覆盖层仅用于预览，切换工程或停止工具后清理。

`ctx.workspace.edit` 内可以使用 `edit.run('kap_joint_create', args)` 等领域命令。位置、材料、连接与步骤具体字段见[命令索引](../mcp-tool-index.md)。可用第三个参数给创建命令命名，再用 `{"$ref":"base"}` 引用新对象。所有命令必须在一次可撤销阶段内完成，禁止跨工程、文件写出、修改授权和自动解锁。

## 自定义页面

静态 HTML 放入包内并声明 `ui.webview`、`ui.contribute`。页面在同源 iframe 中展示，可直接访问应用页面。内联 CSS 与脚本可用，图片用 data URL。用 `kap.connect` 取得传入的 MessagePort，窗口通信通过 port.postMessage 和 ctx.window.postMessage。请自行检查消息结构。实际例子见[页面](../../examples/extensions/menu/view.html)和[插件脚本](../../examples/extensions/menu/src/index.ts)。

使用浏览器或 Windows 版均可运行普通页面。Windows 的 dialog 通过已有独立 WebView2 显示，沿用可拖动标题栏和窗口层级。页面无法直接获取 Go 宿主令牌。
