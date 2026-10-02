# 法线凹凸与印刷明暗

入口：选择纸片 → 右侧「贴图」→「凹凸 / 印刷」。正面和背面分别设置，修改单片会自动隔离与其他纸片共用的材质。

法线控制三维表面的受光方向，让砖缝、木纹、石面等看起来有凹凸；它不移动模型顶点，也不改变板厚、孔槽、刀线或物理稳定性。相关原理见 [Three.js 法线材质说明](https://threejs.org/docs/pages/MeshStandardMaterial.html#normalMap)。

## 屏幕与打印

| 模式 | 屏幕上的三维模型 | 实际印刷文件 |
|---|---|---|
| 默认，仅法线 | 凹凸随场景光线和视角呈现 | 保留原彩色图案，不加入法线光照 |
| 勾选「把凹凸明暗加入印刷图」 | 仍使用三维实时光照 | 把指定方向的明暗烘焙进彩色图；PDF、PNG及上方印刷预览一致 |

普通打印出来仍是平整纸面。烘焙后的明暗是固定的视觉效果，不会随真实光源移动，也不会形成可触摸的浮雕。三维预览使用未烘焙原色，避免明暗重复叠加，因此它与固定光向的印刷图不会完全一致。

## 使用方法

1. 先选择基础材质球或彩色图片。
2. 切到「凹凸 / 印刷」，选择来源：
   - **自动**：使用当前内置扫描材质自带的法线；没有法线时会明确提示。
   - **自定义法线贴图**：导入常见蓝紫色法线图，或选择已有图像资源。默认 OpenGL；DirectX 图选择「Y 翻转」。不要把法线图导入彩色基础图片栏。
   - **灰度高度图**：按白高黑低估算表面倾斜。没有独立图片时从基础材质明暗估算；这是外观近似，图片里的颜色和阴影不等于真实高度。
   - **关闭凹凸**：保留资源与其他材质设置，关闭该面的凹凸。
3. 调整凹凸强度；灰度模式还可调整估算高度。参数先留作草稿，点击「应用凹凸设置」后生效。
4. 法线与基础材质共用缩放、偏移和旋转。多张图片元素继续独立编辑，不会替换基底法线。
5. 若希望打印呈现立体明暗，勾选印刷选项，调整明暗强度、光线方位和光线高度。方位 0° 表示纸面上方，-45° 表示左上方。
6. 检查上方的印刷裁切预览；需要恢复原印刷图时取消印刷勾选。更换材质球会恢复相应面的自动法线，避免沿用不匹配的旧图。

「恢复自动」会重置该面的凹凸参数并关闭印刷烘焙。原始图像仍保留在工程资源中。资源被引用时不能删除，关闭的凹凸也保留引用；彻底解除引用可将来源改为自动/关闭并清空图像资源。

## 资源与输出

- 支持 PNG、JPEG、WebP；单张 20 MiB、最多 6400 万像素。原始图完整保存到 KAPROJ 和生产包。
- 自定义法线与高度推导的工作图最长边为 1024 px；高 DPI 烘焙使用双线性法线采样，分条处理并释放中间画布。提高印刷 DPI 不会补回原图或派生法线没有的细节。
- 法线数据不接受彩色贴图的亮度、对比度或饱和度滤镜；调整滤镜和图片元素不会污染凹凸数据。
- 三维图片、视频、教程和 GLB 使用法线外观；生产印刷是否加入明暗由每面的印刷开关决定。
- 使用中的法线/高度图参与图片有效性检查；启用印刷明暗但没有可用法线时会提示。所有结构与生产门禁继续生效。

## MCP

新增三个工具，UI 与 AI 共用校验、撤销和版本保护：

```json
{"name":"kap_part_normal_get","arguments":{"projectId":"工程ID","partId":"零件ID","side":"front"}}
{"name":"kap_part_normal_import","arguments":{"projectId":"工程ID","partId":"零件ID","side":"front","inputPath":"D:\\Textures\\wood-normal.png","source":"normal"}}
{"name":"kap_part_normal_set","arguments":{"projectId":"工程ID","partId":"零件ID","side":"front","changes":{"strength":1.2,"convention":"opengl","printEnabled":true,"printStrength":0.5,"lightAzimuth":-45,"lightElevation":60}}}
```

`side` 是实物正背面，工具会处理 `flipPrint`。`normalAvailable` 表示当前来源是否有可用凹凸数据。`source:height, assetId:null` 表示从基底估算；`source:normal` 必须指定有效资产。

`kap_preview_image` 查看真实三维渲染，`kap_preview_texture` 查看印刷裁切图；后者默认没有法线光照，只有启用 `printEnabled` 后才烘焙。`kap_material_create/update` 也支持 `normalMap`、`backNormalMap` 配置，适用于明确要共同编辑一个共享材质的操作。

交付示例：[印刷效果对比](../examples/normal-print-comparison.png)、[可编辑工程](../examples/normal-demo.kaproj)、[实际生产包](../examples/normal-production.zip)。
