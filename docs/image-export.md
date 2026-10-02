# 图片导出与 AI 预览

在“导出 → 图片 PNG / JPEG / WebP…”或“文件 → 导出”打开可拖动窗口。选择尺寸、镜头、零件范围、装配姿态、背景和编号，点击“预览”确认，再点击“选择路径并导出…”。桌面版会显示系统保存对话框，取消不会生成文件或改动工程。右下角显示渲染、编码与写入进度。

- PNG：无损，可透明；JPEG：压缩质量可调，不支持透明；WebP：压缩质量可调，可透明。
- 当前视角保留取景、方向和缩放；自动全景会适应选定范围。保存镜头使用其真实构图，不自动重新聚焦。
- “当前时间轴姿态”与“完整装配”分别取当前播放姿态和最终装配。指定时间包括 0 秒的第一帧。
- 图片不包含选择框、坐标轴和编辑器控件。编号为可选项，默认关闭。
- 保存宽高均为 16–4096 px。小尺寸预览保持画面比例；实际文件使用设置的完整分辨率。

## MCP

`kap_preview_image` 直接返回标准 PNG `ImageContent`，让 AI 看到真实画面；不写文件。`kap_export_image` 生成文件，返回实际本机路径，不将图片塞入 JSON。两个工具共享渲染与选项校验，均不改变活动镜头、选择、时间轴或工程版本。

```json
{
  "name": "kap_preview_image",
  "arguments": {
    "projectId": "工程ID",
    "cameraId": "current",
    "pose": "current",
    "width": 1000,
    "height": 750,
    "transparent": false,
    "labels": true
  }
}
```

```json
{
  "name": "kap_export_image",
  "arguments": {
    "projectId": "工程ID",
    "expectedRevision": 12,
    "moduleId": "模块ID",
    "cameraId": "auto",
    "format": "jpeg",
    "quality": 0.92,
    "width": 1920,
    "height": 1080,
    "background": "#ffffff",
    "outputPath": "D:\\Exports\\toy.jpg"
  }
}
```

`cameraId` 可为 `auto`（默认）、`current` 或保存镜头 ID；使用 `current` 须先激活该工程。默认完整装配，选 `pose: "current"`、`time: 秒数` 或 `stepId` 其中一种；步骤 ID 表示该步骤开始姿态。导出范围选择 `moduleId` 或 `partIds`，不同时提供。仅准备实际可见的目标零件及其材质，模块预览不会解码整个工程的图片。

预览最大 1600 × 1600，始终为 PNG。保存支持 `png`、`jpeg`、`webp`；扩展名与格式必须一致。不存在的镜头、目标、时间范围、过期版本或完全不可见范围均明确报错，不返回空白“成功”图。文件默认不覆盖，需要覆盖时明确 `overwrite: true`。

## 验证

`test/image-plan.test.ts` 检查取景、姿态、0 秒动画、范围、无效参数与不修改原工程。`scripts/image-mcp-scenario.mjs` 通过实际原生主机与 MCP STDIO 验证 ImageContent、PNG/JPEG/WebP 文件签名和像素解码、透明度、UI 预览、拖拽、保存路径取消与实际保存。该流程包含在 `scripts/mcp-product-check.mjs`。

交互与参数流程参考 `D:\XListCom\EditorMOX\Ht\assets\editor\image-export.js` 和 `image-export-renderer.js`，参考目录只读。
