# 接入本机 MCP

先启动桌面编辑器。客户端再启动一个带 `--mcp` 的进程，通过标准输入输出转发命令。编辑器只在本机回环地址提供服务。可在 **帮助 → 本地工具连接与配置** 查看连接状态。

## 说明书模板

用 `kap_tutorial_templates` 查询工程选择及可用参数，`kap_preview_tutorial` 按页返回 PNG，`kap_settings_update` 的 `changes.tutorial` 保存选择。[使用示例与错误处理](extensions/tutorial-templates.md#生命周期与-mcp)。

## 先查能力，再按层提交

调用 `kap_tool_search {"query":"插接","stageable":true,"includeSchema":true}` 查可组合的写入。返回的 `arguments`、`required` 和 `inputSchema` 对应单独调用。放进阶段时，子命令可省略工程 ID 和版本，分别由外层的 `projectId` 和 `expectedRevision` 补齐。精确查名用 `names`，一次可查多条。客户端也可以读取工具列表的 `_meta["kaplugin/editor"]`。

[两块板与第三条插接命令](mcp-workflow.md#同一层创建两块板和接头) 演示试算、一次提交和断线核对。写入失败时先看 `details.index`（从 0 开始）、`number`（从 1 开始）、`path`、`cause` 和 `hint`。整层校验失败时按 `phase` 和 `relatedCommands` 查涉及的操作。工具名拼写建议只作提示。

## 复用已有插舌

使用 `kap_load_example` 传入 `{"preset":"projection"}` 打开五舌练习。依次调用 `kap_tab_detect`、`kap_projection_preview`、`kap_projection_apply`。后续用 `kap_projection_list`、`kap_projection_check`、`kap_projection_update` 和 `kap_projection_detach` 管理关联。[完整参数、坐标约定与示例](extensions/projection.md#mcp-与事务)。

## 查询扩展和生产能力

导出前先调用 `kap_export_formats`，用 `scope:"sheet"` 查询刀线，传 `includeUnavailable:true` 获取缺项原因。安装插件后客户端会收到工具列表变化通知。兼容旧客户端时用 `kap_extension_tools` 查询。完整调用和失败处理见[扩展与 MCP](extensions/production.md)。

## 配置

打开 **帮助 → 本地工具连接与配置…**，按客户端要求复制 TOML 或 JSON。**文件 → 应用配置… → 常用路径** 设置 MCP 启动程序，**分类导出** 设置不同文件的保存位置。工具显式传入 `outputPath` 时以指定路径为准。

**升级并重连**　先退出旧版，启动新目录的编辑器，核对底栏版本。检查“常用路径”里是否还指定了旧版 EXE。将新配置中的 `command` 与 `args` 一起更新到客户端，再重启 MCP 连接。连接就绪后可读取 278 个内置工具及已授权的动态扩展工具。

假设应用解压在 `C:\KaPluginEditor`。把下面的路径替换为你机器上的真实 EXE 路径，并合并到客户端已有配置。发布包根目录也提供 JSON 和 TOML 示例。

```json
{
  "mcpServers": {
    "kaplugin_editor": {
      "command": "C:\\KaPluginEditor\\KaPluginEditor.exe",
      "args": ["--mcp"]
    }
  }
}
```

```toml
[mcp_servers.kaplugin_editor]
command = 'C:\KaPluginEditor\KaPluginEditor.exe'
args = ['--mcp']
```

重连后，先让 AI 调用 `kap_scene_query`。如果没有打开的工程，先在编辑器中新建，或调用 `kap_load_example`，传入 `{"preset":"validated-house"}` 创建独立样例。

## 一条可以直接试的指令

> 打开插接小屋样例，列出六片板件的编号、板厚、所属板材与装配步骤。检查装配路径，自动拼板，再执行生产前检查。若有错误，告诉我对应板件和原因。先不要写出文件。

## 自动化顺序

### 层级文件夹

`kap_folder_list` 返回直接成员、上级文件夹和根目录零件。先用 `kap_folder_create` 建组，传入 `name`、可选的 `parentId` 和 `partIds`。嵌套组可以在同一个 `kap_edit_stage` 中用 `as` 和 `$ref` 引用父目录。`kap_scene_query` 指定 `folderId` 可读取包含子目录的零件。

`kap_folder_move` 指定 `folderId` 或 `partIds`，目标 `parentId` 为 null 表示根目录。`kap_folder_update` 可修改名称。`kap_folder_set_state` 可递归设置 `visible` 或 `locked`。`kap_folder_delete` 解散文件夹且保留全部零件。每次写入都建议传入刚读到的 `expectedRevision`。

### 设计和导出

`kap_project_create` 使用本机 **应用配置 → 用户 → 新工程默认值** 中的网格、工艺、印刷和物理参数。导入工程与内置样例保留自己的参数。批量生产前请核对返回的工程和板材设置。用户在 **当前工程** 中应用修改也会更新工程版本。

`kap_export_production` 未指定 `includeTutorial` 或 `requiredFormats` 时，分别读取 **生产包与教程** 中的说明书和 CDR 偏好。若本次订单必须交付 CDR，请显式传入 `requiredFormats: ["cdr"]`，并确保已安装且启用对应扩展。

1. 用 `kap_scene_query` 获取 `projectId`、`revision` 和目标 ID。只在需要时取详细几何。
2. 每个模块调用一次 `kap_edit_stage`，写入前传 `expectedRevision`。各阶段之间用 `kap_preview_image` 查看结果。版本冲突时重新读取，断线后先核对上次写入状态。
3. 用 `kap_physics_settings_set` 设置 `changes` 中的 `mechanismLoadMode` 和 `mechanismDurationSec`。按时长模式取 `duration`，完整输入周期取 `full-cycle`。独立受载检查可明确指定 `durationSec`。
4. 用 `kap_layout_pack` 拼板。运行 `kap_production_preflight` 时传 `background: true`，用返回的 `jobId` 和工程 ID 查询 `kap_production_preflight_status`，设 `includeResult: true`。检查 `result.valid` 后再导出。
5. 使用 `kap_export_production` 指定 `outputPath`、`includeTutorial` 及 `background`。用 `kap_export_production_status` 获取结果路径。需要中止时使用对应的 `_cancel` 工具。

## 连接异常

`EDITOR_NOT_STARTED` 表示客户端尚未打开。`EDITOR_OFFLINE` 时检查编辑器底栏是否已经连接，升级后重新启动编辑器和 MCP 会话。若任务中断，先读取 `kap_diagnostics_read` 的错误摘要，确认工程 ID 和版本后再继续。

[按层建模的详细命令](mcp-workflow.md) · [完整工具参数](mcp-tool-index.md) · [诊断日志](diagnostic-logs.md)
