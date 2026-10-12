# KaPlugin Editor

用于设计平面卡纸拼接玩具的独立 Windows 编辑器：从二维轮廓、孔槽和板厚建立零件，创建真实成对插接，配置正反印刷与装配步骤，再输出模切或激光工艺的生产资料。

## 启动

运行 `D:\XListCom\KaPluginUserApp\KaPluginEditor.exe`。保留同目录的 `WebView2Loader.dll` 和 `static` 资源目录；目标电脑需要 Microsoft Edge WebView2 Runtime。启动时显示加载状态，载入失败可重试。源码位于 `D:\XListCom\KaPluginEditor`。

1. **文件 → 新建工程**，创建矩形、圆形或多边形卡纸。
2. 在右侧调整真实毫米尺寸、板厚和姿态，用 **零件 → 生成成对插接连接** 同时生成插舌与承接槽。
3. 选中纸片，在独立 **贴图** 页签为正背面导入或拖入图片，调整缩放、偏移和旋转，再安排装配步骤。
4. 在 **生产** 面板设置工艺和板材，自动拼板、检查并导出整套生产 ZIP。
5. 用 **Ctrl+S** 保存包含图片和排版的 `.kaproj` 工程包。

桌面首次手动保存会打开系统保存窗口；随后 **Ctrl+S** 先应用当前属性表单的有效草稿，再复用已选路径。**Ctrl+Shift+S** 另存为，**Ctrl+W** 关闭当前工程。关闭使用独立的“保存 / 不保存 / 继续编辑”三按钮确认窗口，继续编辑会保留草稿。MCP 保存不弹窗：有 `outputPath` 时写到指定位置，否则写入 `%LOCALAPPDATA%\KaPluginEditor\exports`。生产导出默认也进入 exports；浏览器版通过浏览器下载。

桌面工作区会写入本机恢复文件，下次启动可恢复工程、保存路径和保存状态，不受本机端口变化影响。自动恢复不代替正式工程文件；撤销历史仍只保留在当前会话中。

菜单支持二级项目和互斥展开。编辑浮窗可拖动、置顶并记住位置，不加暗色或模糊遮罩。坐标默认使用局部模式，顶部“世界 / 局部”“自动选择”“显示变换控件”直接控制画布交互。

## 生产输出

整套 ZIP 包含同版正反印刷 PDF、逐板 AI/SVG/DXF 刀线与正反 TIFF、BOM、制造参数、检查记录、工程包、校准条及装配图解。输出使用真实毫米尺寸，可作为印刷与切割资料；当前印刷 PDF/TIFF 为 **RGB**。如承印方要求 CMYK、专色或 ICC，应按其印前要求处理。

先按 100% 实际大小制作首板，检查纸板实测厚度、刀缝、套准和试插配合，再决定后续制作数量。软件几何检查不构成承载、耐久、量产或玩具安全认证。

## MCP 本机控制

先手动打开客户端。配置名为 `kaplugin_editor`，`--mcp` 只连接已经运行的编辑器，**不会自动启动窗口**。当前目录提供 251 个实际工具，AI 和手工操作共用命令、校验与撤销记录。点击底栏 **本地工具** 可打开专用连接面板，查看状态、复制配置或重新连接。机构功能和本次阶段发布范围见 [机构发布说明](docs/gear-release-status.md)。

```json
{
  "mcpServers": {
    "kaplugin_editor": {
      "command": "D:\\XListCom\\KaPluginUserApp\\KaPluginEditor.exe",
      "args": ["--mcp"]
    }
  }
}
```

`kap_part_texture_import` 可直接给指定纸片的指定面贴图。默认导出返回本机文件路径；明确调用 `kap_preview_image` 或 `kap_preview_texture` 才把场景/裁切贴图预览返回给 AI。

## 文档

- [操作指南](docs/user-guide.md)：界面、轮廓、材料、模块、步骤、保存与常见问题。
- [生产工作流](docs/production-workflow.md)：从空工程制作两板插接观测台，双工艺、拼板、校准与交付文件。
- [MCP 工作流](docs/mcp-workflow.md) · [完整工具目录](docs/mcp-tool-index.md)
- [桌面构建与桥接](docs/desktop.md) · [核心 API](docs/core-api.md)
- [参考目录完整性报告](docs/reference-integrity.json)：617 个参考文件与初始 SHA-256 基线一致。

开发时在源码目录执行 `npm install`、`npm run dev`，浏览器打开 `http://127.0.0.1:4183`。`npm test` 执行测试；`npm run catalog` 生成工具目录；`npm run build` 生成前端资源。桌面封装及完整发布目录要求见 [desktop.md](docs/desktop.md)。


装配视频现支持逐帧 MP4 导出、原生保存路径、进度取消及 MCP 后台任务，详见[装配视频说明](docs/video-export.md)。

每板AI刀线、TIFF印刷格式与CDR支持状态见[生产文件说明](docs/production-art-files.md)。
