# KaPlugin Editor

- 开发功能前，先检查项目是否已有相同或相近的功能，查阅现有界面入口、实现、MCP 工具、扩展接口和测试。优先复用或整合已有能力，避免重复开发和功能冲突。

- 源码在本目录。用户指定最终可运行成品发布到 `D:\XListCom\KaPluginUserApp`；本目录 `release` 可用于集成暂存。`D:\XListCom\EditorMOX\Ht` 及其子目录严格只读，不运行会写入其中的构建或脚本，不继承该项目的发布路径。
- 用户要求先完成技术验证再正式开发，gate 记录在 `docs/technical-validation.md`。目标范围与验收见 `docs/plan.md`、`docs/acceptance-matrix.md`。
- 开发和修改界面时，尽量复用 `src/ui/` 中的弹窗、表单、按钮等组件，先查阅 `docs/ui-components.md` 和现有用例。确有重复时优先提取公共组件，专用交互可以就地实现。重构时保留原有样式、焦点、快捷键、拖拽、取消和保存行为。
- JS、TS 与界面样式使用项目的 ESLint 和 Prettier 配置。提交前运行 `npm run lint`、`npm run format:check`，弹窗改动在构建后运行 `npm run test:dialogs`。
- 以中文沟通。界面匹配参考项目的深灰编辑器布局；不是原纸模演示页的浅色展示站。
- 领域模型以毫米、XYZ 角度制、稳定 ID 为准。二维轮廓为真源，三维网格、刀线与教程均为派生输出。
- UI 和 MCP 使用同一领域命令；必须检查 schema、锁定、引用和 revision。原子批处理失败不能留下部分改动。
- 每个注册 MCP 工具必须有实际 handler，不使用任意 eval/JavaScript 执行接口代替缺失能力。
- 原生主机独立命名 `KaPluginEditor`；MCP `kaplugin-editor-local` / `kaplugin_editor` / `kap_` 工具前缀。
- MCP 不自动打开窗口；只连接已经运行的编辑器。只监听 loopback，验证来源与 token；超时/断线不自动重放写操作。
- 文件默认不覆盖，明确 overwrite 才覆盖。不得向参考目录写出文件。资源只在本机处理，正式前端依赖离线打包。
- `npm run build`、领域测试、UI/MCP 工作流与客户端运行验证应与实现范围匹配。不能把演示模型成功当作通用编辑完成。
- 多 Agent 并行按目录所有权协作；改变共享类型和接口前通知相关 Agent。禁止覆盖他人正在修改的文件。
- 用户明确要求允许长时间计算：物理、几何、生产检查、导出及其长计算验证不得设置固定 wall-clock 超时上限。保留主动取消、真实异常、源失效和进程退出处理；不得把耗时长当作失败。观察工具可以分段返回进度，但观察窗口不是计算截止时间。优先优化计算方法、缓存与重复工作，不能用超时限制替代性能优化。
- 2026-12-17 首个 GitHub 版本 v0.1.0 的发布源码为 40eb6df，来自交付版 7d130fe。主分支合并了交付修复，保留独立研发中的机构代码。本机历史部署记录仍在 docs/delivery-20261013.md。
- 按用户确认，先前这台机器的 STATUS_ACCESS_VIOLATION 已解决，原因是原电脑 CPU。未通过关闭 JS 引擎优化绕开此问题。
- Windows CI、打包及发布方式见 docs/development.md。源码包含 WebView2 Loader 和分发许可。release/ 属于本地历史暂存，新的便携包使用 tmp/portable 和 tmp/artifacts。
