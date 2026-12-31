# Three.js 视口、教程与生产印刷 API

## 教程接收位置与图像比例

模块图和步骤图现在根据真实连接与已定义的装配先后关系保留承接片。当前件为实色，承接片为可辨认灰色并显示编号；红箭头使用两端局部连接锚点转换后的实际位置。蓝色孔边仅描绘已有孔轮廓，蓝圈只是连接定位标记，不会生成或伪装缺失孔槽。右侧提供最多两处具有代表性的连接特写；优先不同承接件，同一承接件则选择相距较远的位置。

模块每9片的续行使用该行专属图像，不再重复整模块缩略图。模块图按1100×570实际视框渲染，所有嵌图使用等比contain，避免原1100×740压成1100×570的问题。步骤图采用相同方式保留比例。工程、连接、步骤方向均不修改；未定义的方向不编造安装位移。

`src/render/tutorial-context.ts` 提供纯上下文规划，`tutorial-snapshot.ts` 合成总览和接口特写。对应测试包括未来承接片排除、内外连接顺序、未知方向、图像比例和真实WebGL接收片/孔位渲染。

实现位于 `src/render/` 和 `src/io/render-exports.ts`，直接使用独立项目的 Three.js 0.180.0。没有复制或修改 Ht。视觉与材质制作沿用原 KaPlugin 的薄板挤出、程序材质和左右图解思路，所有数量来自当前工程。

## EditorViewport

```ts
import { EditorViewport } from './render/viewport';
const viewport = new EditorViewport(host, {
  onSelect(ids) { /* 调用共享选择命令 */ },
  onTransform(id, position, rotation, scale) { /* 调用共享零件变更命令 */ },
  onCameraChange(camera) { /* 可选：存储临时视角 */ }
});
viewport.setProject(project);
viewport.setSelection(ids);
viewport.setViewState(workspace.view);
viewport.setPlayback(workspace.playback);
```

- `setProject(Project | null)`：根据 ID/revision 重建派生场景；切换工程时自动适配视角，同一工程编辑保留视角。
- `setSelection(string[])`：高亮选中零件。单个可编辑零件可显示 TransformControls；多个选择只高亮。
- `setViewState(ViewState)`：打印材质、白模、模块色；标签、网格、局部/世界坐标；选择/移动/旋转/缩放；整体爆炸。
- `setPlayback(PlaybackState)`：更新派生动画姿态，不写工程。
- `setCamera(CameraPreset)`、`getCamera()`：透视/正交视图；正交 zoom 按基准 400mm 高度归一化，保存后重开保持实际可视范围。
- `fit(ids?)`：适配全部可见零件或选定 ID，兼容偏离原点的产品。
- `resize()`：手工尺寸刷新，同时已有 ResizeObserver 自动处理。
- `capture(options?) → Promise<string>`：返回 PNG dataURL；使用独立渲染器，默认保留当前视角、播放和材质状态。
- `dispose()`：释放监听、控制器、场景纹理/几何/材质、阴影缓冲及 WebGL 上下文。

`onTransform` 仅在实际拖动结束时调用一次，位置为 mm，rotation 为 XYZ 度数。scale 是本次缩放比例（初始 `[1,1,1]`），只有缩放动作返回。领域层应将比例应用到二维轮廓、孔和板厚，再通过 setProject 更新；不要把临时 Three scale 持久化为工程尺寸。

锁定、步骤预览、正在播放、爆炸或二维排布状态不显示操作柄，避免把展示姿态错误提交为装配基准。2D 模式显示所有零件的正交平面排布，排布不写入零件坐标；`split` 按 3D 处理，外层 UI 负责并列二维编辑器。Shift 点击可切换多选。键盘快捷键和框选由外层 UI 管理。

## 几何、材质与动画约定

零件本地 XY 是轮廓真源，沿本地 Z 对称挤出；孔为真实贯穿几何。三个材质索引分别表示打印正面、背纸和切边。物理 +Z 使用正面，-Z 使用背面；`flipPrint` 交换两面。背面 UV 的 X 方向相反，使从背面观看时图像保持正常方向。

程序材质涵盖 paper/wood/brick/plaster/stone/roof/tile/image。前后可分别引用 Asset 图像；纹理必须是工程内嵌 data:image 资源。`textureScale` 是 UV 平铺倍率，`textureRotation` 是角度，旋转中心为 `[0.5,0.5]`。程序木梁与线条读取本地毫米 `printFeatures`。

`PlaybackState.time` 是整个步骤序列的绝对秒数。`stepId` 非空时固定查看该步骤，并按 `time - 前序步骤总时长` 计算进度；方向归一化后乘 distance，smoothstep 插值从离位到装配基准。后续步骤首次使用的零件隐藏，已完成结构变浅。未被任何步骤引用的零件作为背景结构显示。

`stepId=null, playing=false, time=0` 表示完整装配；选中某步骤时 UI 应同时设置该步骤全局起始时间。整体爆炸和步骤位移都只改派生场景，不改 Project。渲染层不会自行推进 playback.time，时间轴拥有时钟。

## 导出 API

```ts
import {
  exportGLB, exportPNG, generateTutorial,
  exportFlatPart, createPrintCanvas
} from './io/render-exports';
```

| 函数 | 返回与用途 |
| --- | --- |
| `exportGLB(project)` | `Promise<Blob>`，标准二进制 GLB；基准装配姿态、可见零件、嵌入材质贴图。父节点缩放 0.001 将 mm 转为 glTF 米；不包含辅助网格/标签/地面和时间轴动画。 |
| `exportPNG(project, options?)` | `Promise<Blob>`；任意投影、尺寸、背景/透明、标签、模块/零件范围和预览状态。 |
| `generateTutorial(project, options?, onProgress?)` | `Promise<{html,pdf,images}>`；完整离线 HTML、按工程模板排版的 PDF、各视图 PNG dataURL 及 metadata。默认 A3 竖版，见[说明书模板](extensions/tutorial-templates.md)。 |
| `exportFlatPart(project,partId,{side,dpi?,bleed?})` | `Promise<{blob,widthMm,heightMm}>`；用于生产的满版印刷 PNG，默认 300dpi，尺寸为轮廓包围盒加双侧 bleed。 |
| `createPrintCanvas(project,part,side,widthMm,heightMm,dpi?)` | `Promise<HTMLCanvasElement>`；复用同一生成器的满版画布，制造拼板可直接合成。调用方完成后应将 canvas 宽高设为 1，释放像素。 |

PNG options：`width,height,transparent,background,labels,view,playback,camera,fit,partIds,moduleId,arrows`。`view` 可传 Partial<ViewState>。`fit` 默认 true；关闭时保留 camera 的实际构图。尺寸 16–8192px，最多 3200 万像素。

教程 options：`title,dpi,signal,includeModules`；默认 150dpi，允许 72–240dpi。进度回调签名 `(progress:number,message?:string) => void`。教程依次生成正反完成图、模块爆炸图、步骤安装图，采用红色方向箭头、零件编号、已安装浅色背景。模块零件每 9 个拆成续行、每页 3 行，步骤每页 4 格；页数随实际内容增长。没有步骤时会按模块生成示意步骤，并在封面注明。较长说明在补充页保留全文。所有项目文字通过 canvas 绘制，因此 PDF 中文不依赖外部字体嵌入；HTML 完全内嵌，无网络图片。

## 生产正反面与出血

`exportFlatPart.side='front'` 表示物理 +Z 面，`'back'` 表示物理 -Z 面，`flipPrint` 生效。每个图像都从对应面的外侧观看：front 横轴对应本地 +X，back 横轴对应本地 -X。生产双面拼板应根据选定翻面轴对背面放置位置进行配准；不要额外反转图像内部文字。返回宽高不含任何页面缩放，像素约为 `mm / 25.4 * dpi`。

印刷图使用与三维完全相同的纹理、重复和 UV 旋转，但没有照明、阴影、曝光和色调映射。当前返回包含 bleed 的满版纹理矩形，未裁掉孔和轮廓外区域；制造层负责按正面/背面坐标裁切轮廓、孔和出血。纹理会在边界继续平铺。PNG 为 RGB 工作流，不提供 CMYK/专色/ICC 印前转换。

## 渲染生命周期与验证

每次独立导出都在资源载入后 `setTimeout(...,0)` 等待任务切换，再执行首次 WebGL 渲染；导出不依赖主画布，也不切换主画布工程或时间。SnapshotRenderer 可在一次教程中复用；成功、异常和取消结束都会 dispose。

- `test/render-geometry.test.ts`：挤出厚度、真孔面积、材质面分组、背面 UV、XYZ 度数、步骤采样、37件平面排布、任意偏移相机适配。
- `test/render-browser.test.ts`：独立临时 Vite 服务与隐藏 Edge，导入实际示例，运行 Three 视口、PNG、GLB、正反生产图和不同数量工程的 A3 教程；验证文件头、PDF/HTML 页数、源工程不变和浏览器异常。另用四色图像实测生产正面/三维正面、flipPrint 后生产背面/三维背面的图案方向一致，背纸颜色正确交换。

2026-09-29 实测：7 项测试通过。31 件 / 8 模块工程生成约 2.89MB GLB、6 页 A3 教程和 18 张图；另一个 3 件 / 无模块 / 无步骤工程生成 3 页教程。生产正面四色检查点为 `[255,0,0,255]`，对应三维正面为 `[254,42,31,255]`（保留光照）；flipPrint 后正面为绿色背纸 `[0,255,0,255]`，背面印刷与背面三维的相同位置仍为红色。图面截图保存在本机临时目录 `kap-render-check`，作为本次检查材料，不加入工程文件。

以上 API 返回内容，实际本机路径选择、命名、覆盖策略、作业状态与保存由外层 IO/桌面桥处理。

