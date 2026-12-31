# 投影与几何开发指南 · EXT API 1.1

[用户教程](../user-guide.md#投影开孔) · [TypeScript 定义](../../sdk/index.d.ts) · [全部挂载点](api.md) · [示例清单](../../examples/extensions/projection/extension.json) · [示例实现](../../examples/extensions/projection/src/index.ts)

## 用五舌插接示例上手

1. 在 KaPlugin Editor 0.2.1 或更高的兼容版本中，按 **Ctrl+Shift+X → 从文件安装**，打开 `examples/packages/examples.projection.kaext`。只在信任本机示例时同意权限。
2. 在 **文件 → 样例 → 五舌插接 · 投影开孔** 中试用「同边舌组」「45° 居中」「试插 +0.2 mm」。二维图中显示 T1 至 T5，三维图中显示独立的插入方向线。按钮只改变本次草稿。
3. 切到「当前装配位置」。当两片已对齐且双板试装通过时，右键点 **按当前姿态开孔并连接**。此扩展命令提交真实的可撤销编辑。主界面工程版本变化后，窗口要求重新读取。
4. 在扩展中心查看日志，禁用扩展后确认自定义控件和标注消失。已生成的孔、关联与连接都是原生工程数据。
5. 开发时在源码根目录执行 `npm ci` 和 `node cli/kap-ext.mjs package examples/extensions/projection tmp/my-packages`。自建扩展请使用独立 ID，不要覆盖其他作者的包。

![扩展提供的定位、间隙、三维方向线与孔位标注](../images/projection-extension.png)

## 最小接入

新清单的 `engines` 设为 `{"kaplugin":"^0.2.1","api":"^1.1.0"}`。全部几何和投影读取都需要 `project.read`。要求显示窗口或贡献界面时添加 `ui.contribute`，标注再添加 `canvas.draw`。需要写入时增加 `project.write`。扩展自己的 MCP 工具还需要 `mcp`。

```ts
import {defineExtension} from '@kaplugin/sdk'

export default defineExtension({
  activate(ctx) {
    ctx.commands.register('openPair', () => {
      const [partA, partB] = ctx.selection.get()
      if (!partB) throw Error('请依次选插舌板和承接板')
      ctx.projection.open({partA, partB})
    })
    ctx.commands.register('fit', () => ({clearance: 0.18}))
    ctx.commands.register('cut', async () => {
      const [partA, partB] = ctx.selection.get()
      const p = ctx.projects.active()
      const plan = ctx.projection.preview({partA, partB})
      if (!plan.cuttable || !plan.fits || !plan.placed) throw Error('请先核对真实装配位置')
      await ctx.workspace.edit('生成真实插接', {expectedRevision: p.revision}, edit => {
        edit.projection.apply({partA, partB, connect: true})
      })
    })
  }
})
```

在 `contributes.commands` 中注册上述三个命令。将 `openPair` 挂到 `menubar.parts`，将 `cut` 挂到双板选中时的右键菜单。为 `fit` 添加以下贡献声明。

```json
{
  "projectionProviders": [
    {"id":"fit18","type":"clearance","title":"间隙 0.18 mm","command":"fit","location":"projection.target"}
  ]
}
```

## 工具窗的挂载位置

通过 `menus` 的 `location` 指定按钮或右键命令。能读取 `{args, plan, features}`，首次识别或输入无效时 plan 可能为空。使用 `when` 控制可见性、`enablement` 控制可用性。条件包含 `projection.ready`、`projection.fits`、`projection.placed`、`projection.linked`、`projection.cuttable`，并支持项目、选择和平台条件。操作按 group、order、扩展 ID 排序。

| 位置 | 适合的用途 |
| --- | --- |
| `projection.toolbar` | 顶部工作流命令、导入规则 |
| `projection.source` | 插舌识别或根部选择 |
| `projection.target` | 工艺、落点、间隙预设 |
| `projection.results` | 读取尺寸和检查 |
| `projection.footer` | 显式提交或导出命令 |
| `context.projection` | 独立窗口内的右键操作 |

## 贡献投影提供程序

`projectionProviders` 中每项指定唯一 id、type、title 和已注册的 command。调用按只读权限执行。前三类以按钮触发，后两类在预览结果就绪时运行。所有几何均由宿主重新校验，扩展不能直接提交预览多边形替代原生复算。

| type | 返回值 | 行为 |
| --- | --- | --- |
| `detect` | `{roots: [[[x1,y1],[x2,y2]], ...]}` | 使用 A 局部轮廓上的有向根部，按逆时针穿过舌尖。可自行用轮廓和历史连接识别榫型 |
| `placement` | `{placement: {point:[0,0],face:"front",inclination:45,rotation:0,reverse:false}}` | 目标点位于 B 局部中面，旋转单位为度。只预览，不移动工程中的 A |
| `clearance` | `{clearance:0.2}` | 覆盖本次总间隙，刀缝补偿仍由生产导出统一完成 |
| `overlay` | 数组，每项含 points 及可选 color、text | 两维点在 B 刀模标注，三维点在 B 局部试装空间画折线。颜色使用六位十六进制。仅用于预览 |
| `validate` | `{message:"建议试切"}` 或空 | 在预览中追加建议。正式生产门禁需使用 validators 和工程必检规则 |

## 坐标、拾取与独立绘制

- `ctx.geometry.localToWorld(partId, xyz)` 与 `worldToLocal` 在设计姿态下转换坐标。`relativePose(A,B)` 返回 A 相对 B 的 position 和 XYZ 欧拉度。二维 XY 以毫米表示，Y 向上，前面沿 +Z。
- `ctx.geometry.section(A,B,fraction)` 计算整个 A 在 B 厚度范围内的截面和直切投影。fraction 从 B 的 +Z 面 0 走到 −Z 面 1。返回 z、section 和 envelope。两种几何均为多多边形数组，每一项的首环为外界，其余为内孔。仅贴住表面的零体积材料不会连接相邻孔。
- `ctx.geometry.contact(A,B)` 给出实体相交、穿透量、距离与轴。`sweep(A,B,offset)` 检查 A 从世界偏移量到当前姿态的连续直线装入，返回首次及末次干涉比例和所有区间。几何检测使用实际轮廓及孔洞。
- `viewport3D` 工具收到射线、命中点、局部与世界法线、localPoint 和 face（front、back 或 edge）。`canvas2D` 工具收到 point、snapped、gridSize 和当前板 ID。投影计算不采用相机透视、爆炸图偏移或动画临时姿态。
- `ctx.canvas.draw(shapes, '2d')` 和 `ctx.canvas.draw(shapes, '3d')` 分别写入独立预览层，前者为刀模局部坐标，后者为世界坐标。可使用 closed、fill、dashed、opacity、width。调用 `ctx.canvas.clear('2d')` 清理单层，无参数清理全部。本机视图只保存真实板件。
- 只读查询由编辑器内的 JavaScript 回调直接调用。不会返回 DOM、主程序数据库句柄、宿主令牌或图片原始字节。只读回调禁止改选和改写工程。

## 事件

用 `ctx.hooks.on(name, handler, priority)` 注册。若扩展只监听事件，请在 activationEvents 中声明首次激活事件。回调可读取调用时的工程快照。对普通投影操作，onWill 回调可返回 `{cancel:true,message:"原因"}`。已在等待编辑器写入的扩展不会同步重入自身，避免命令死锁。操作成功事件在整个事务提交后才发送。

| 事件 | 参数或时机 |
| --- | --- |
| onDidOpenProjection、onDidCloseProjection | 窗口打开与释放，含工程、版本及两片 ID |
| onDidPickProjectionPart、onDidPickProjectionRoot | 选板或手动选定根部后，根部携带 root |
| onDidChangeProjectionPose、onDidChangeProjectionSection、onDidChangeProjectionSelection | 试装参数、剖切比例和选中舌的 tabIds。选中同一边时，选择事件还附带 edge，代表整组 |
| onWillDetectTabs、onDidDetectTabs | 识别输入 args，完成后附带 result.features 和按 A 板刀模分组的 result.edges |
| onWillPreviewProjection、onDidPreviewProjection | 输入参数与预览结果。连续输入会取消旧计算，已丢弃的结果不再回调 |
| onWillApplyProjection、onWillUpdateProjection、onWillDetachProjection | 写入前 args，开孔和更新还提供复算的 plan |
| onDidApplyProjection、onDidUpdateProjection、onDidDetachProjection | 成功结果 result、revision，包含变更的关联和板件 ID |
| onWillCheckProjection、onDidCheckProjection | 显式执行关联检查前后，结果限于本次检查 |
| onDidChangeProjectionLinks | 工程、版本及 links，包含状态、板件和派生连接 ID |
| onDidFailProjection | 失败原因 message，命令错误附带 code。取消中的过期预览不触发失败提示 |

## MCP 与事务

先用 `kap_load_example` 传入 `{"preset":"projection"}`，再通过 `kap_scene_query` 读取实际工程 ID、revision 和两块板件的稳定 ID。以下参数中的 A、B、P 和版本号需替换为当前工程值。

```json
{"name":"kap_tab_detect","arguments":{"projectId":"P","partA":"A"}}
{"name":"kap_projection_preview","arguments":{"projectId":"P","partA":"A","partB":"B","placement":{"point":[0,0],"face":"front","inclination":45,"rotation":0},"section":0.5}}
{"name":"kap_projection_apply","arguments":{"projectId":"P","expectedRevision":0,"partA":"A","partB":"B","placement":{"point":[0,0],"face":"front","inclination":45,"rotation":0},"moveSource":true,"connect":true}}
```

**同时创建插舌和槽**　用 `kap_tab_detect` 返回的 `straightEdges` 选择一条足够长的直外边。每条边含零基 `index`、局部起止点 `start/end`、中点、外法向 `normal` 和长度。轮廓变更后重读索引。给 `kap_projection_preview`、`kap_projection_apply` 或插件接口传相同的 `newTab`。省略该字段时沿用已有插舌。

```ts
const {straightEdges} = ctx.projection.detect({partA})
const edge = straightEdges.find(e => e.label === '下边' && e.length >= 65)
if (edge) {
  const newTab = {edgeIndex: edge.index, width: 9, depth: 4, offset: 0, count: 3, pitch: 27}
  const params = {partA, partB, newTab}
  const plan = ctx.projection.preview(params)
  ctx.log.info(JSON.stringify({canCut: plan.cuttable, fits: plan.fits, placed: plan.placed}))
  ctx.projection.open(params)
}
```

`offset` 从边中点沿起点到终点计量，负数表示反向。`pitch` 是中心距，多舌时必填且须大于舌宽。`name` 指定连接名称。预览中的 `sourceAfter` 和 `after` 分别给出 A 和 B 的新轮廓。确认前检查 `fits` 和 `placed`。新建舌槽不可同时指定已有的 `roots`、`tabIds`、`projectionId` 或 `referenceOnly: true`。要改已生成的槽，使用关联的更新命令。原有 `kap_connector_create` 仍兼容已对齐的单舌正交插接。

**按边选择插舌**　`kap_tab_detect` 和 `ctx.projection.detect` 返回 `edges`。每组给出 `label`（刀模方向）、`direction`（A 局部向外单位向量）和 `tabIds`。相互平行但不共线的台阶分开编号。切换边时，给预览及写入命令传入同一组 `tabIds` 和试装 `placement`。B 的入口由 `placement.face` 决定。已关联的孔位也能用新的自动识别 ID 换边。若按手选根部检测，提交相同的 `roots` 及对应的 ID。轮廓修改后重新识别。

```ts
const {edges} = ctx.projection.detect({partA})
const bottom = edges.find(e => e.label === '下边')
if (bottom) {
  const trial = ctx.projection.preview({
    partA, partB, tabIds: bottom.tabIds,
    placement: {point: [0, 0], face: 'front', inclination: 90}
  })
  ctx.log.info(JSON.stringify({selected: trial.selectedTabIds, issues: trial.problems}))
}
```

- **识别与预览**　不指定 placement 则按真实位置。指定 roots 可选择异形舌。tabIds 只在本次轮廓版本内使用。section 从入口 0 到出口 1，和整板的固定正背面坐标分开。cuts 是最终孔轮廓，sweep 是沿插入方向的让位范围。切割条件 cuttable、双板配合 fits 和实际是否已在位 placed 含义不同。
- **应用**　默认 linked 为 true，仅开 B。moveSource 同步摆放 A，connect 要求真实位置对齐且可装入，referenceOnly 仅存参考。edge 允许开边，relief 使用扫掠让位，clearance 是总间隙，stockFit 恢复跟随承接板工艺。写入必须带 expectedRevision。
- **复核**　`kap_projection_list` 查询关联，`kap_projection_check` 提供状态和问题。用 `kap_projection_preview` 传入 projectionId 预览差异。更新默认采用保存的相对位置，也可 useCurrent 跟随实际姿态。
- **更新或解除**　`kap_projection_update` 和 `kap_projection_detach` 使用 projectionId 和 expectedRevision。解除时保留孔槽并移除派生连接。多组更新通过 `kap_batch` 或 `kap_edit_stage` 提交，各子命令使用同一源 revision，任一失败整体回滚。
- **插件**　`ctx.projection.detect/preview/check/list` 接收同名工具参数，自动使用当前快照的项目 ID。`ctx.projection.open` 打开原生面板。写入使用 `edit.projection.apply/update/detach`，由 workspace.edit 提供 revision。快速查询和正式投影使用同一几何核心。
- **生产**　更新孔槽后重新拼板，按实际装配方向复核步骤，执行 `kap_production_preflight`。孔位通过只代表这两块板在指定路径下的检查结果。导出前另用 `kap_export_formats` 核实可用格式。
