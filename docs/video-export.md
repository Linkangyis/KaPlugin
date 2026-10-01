# 装配播放与 MP4 导出

从 **导出 → 装配视频 MP4…** 或时间轴 **导出视频** 进入。默认 1280×720、30 fps、12 Mbps，支持 1080p、60 fps、自定义偶数尺寸、码率与时间范围。点击开始后先选择保存路径；取消路径选择不会生成文件。右下角共用任务卡显示实际帧数、进度与耗时，在保存阶段之前可以取消。

镜头可选自动全景、当前视角或工程保存镜头。导出保留所选镜头的方向和投影，并一次性框住全部装配运动范围，避免逐帧缩放或切掉正在插入的零件。输出为白底、无音轨的 H.264 MP4。原工程、当前视角与播放时间保持不变。

实时自动播放随显示刷新更新姿态，使用实际经过时间推进；不会再被原来的 70 ms 定时器限制在约14次更新/秒。隐藏窗口、拖动时间轴及耗时操作期间暂停时钟，恢复后不补发积压帧。实际预览速度仍取决于模型复杂度和设备。

视频按指定帧率逐帧生成，与实时预览速度无关。帧数为 `ceil((endTime-startTime)*fps)`；采样点为 `startTime+i/fps`，输出时间戳为 `i/fps`。非整帧范围向上取整，文件时长最多比所选范围多不足一帧。

## AI / MCP

工具目录新增三项，总计115项。长视频推荐后台导出：

```json
{
  "name": "kap_export_video",
  "arguments": {
    "projectId": "工程ID",
    "expectedRevision": 12,
    "width": 1280,
    "height": 720,
    "fps": 60,
    "bitrateMbps": 12,
    "background": true,
    "outputPath": "D:\\XListCom\\KaPluginUserApp\\exports\\assembly.mp4"
  }
}
```

- `kap_export_video_status({projectId,jobId})`：查询阶段、进度、耗时；`completed` 的 `result.path` 才表示实际保存成功。失败原因在 `error` 中；任务记录只保留最近20个已结束作业，不包含贴图或视频字节。
- `kap_export_video_cancel({projectId})`：立即请求取消。`cancelled:1` 表示已发出取消，之后查询应得到 `cancelled`；写入已经开始时返回0。取消/查询有独立认证通道，不排在长导出后面。
- `background` 省略时同步返回保存结果。`cameraId` 省略为自动全景，`current` 为当前视角，其他值为保存镜头ID。

后台任务使用开始时的工程快照，即使后续编辑或关闭工程，结果仍对应回执中的 `revision`，仍可查询与取消。全应用同时只生成一个视频，多次请求返回 `VIDEO_EXPORT_BUSY`。只有显式 `overwrite:true` 才覆盖文件。参考项目目录始终禁止写入。

## 编码与验证

参考只读项目 `D:\XListCom\EditorMOX\Ht\assets\editor\video-export.js` 的确定性采样、后台编码、有界帧队列及取消流程。WebCodecs H.264 编码器在独立 Worker 中运行，硬件配置实际初始化失败后尝试其他配置；未输出原始帧最多4张。设备不支持时明确失败，不转为实时录屏。

使用离线打包的 Mediabunny 1.61.0 封装分片 MP4；压缩片段存为 Blob，不构造整部视频的连续 ArrayBuffer。其未修改源码和 MPL-2.0 许可随客户端放在 `licenses/frontend/mediabunny`。[官方封装接口说明](https://mediabunny.dev/guide/writing-media-files)。保存上限2 GiB，预计超限时提示降低码率或分段导出。

测试覆盖真实 H.264 编码、逐包帧数与时间戳、浏览器实际解码及运动、固定镜头、取消后重新导出、路径选择、后台快照、MCP 并发控制和零件/时间轴状态保持。`scripts/timeline-performance-check.mjs --playback-seconds 5 --video-seconds 3` 在独立原生 WebView2 和只读工程副本上测量播放，并用本机 FFprobe/FFmpeg 验证和完整解码视频；FFmpeg仅用于开发验收，产品不依赖系统 FFmpeg。
