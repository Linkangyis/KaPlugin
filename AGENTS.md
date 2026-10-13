# KaPlugin Editor

- 源码在本目录。用户指定最终可运行成品发布到 `D:\XListCom\KaPluginUserApp`；本目录 `release` 可用于集成暂存。`D:\XListCom\EditorMOX\Ht` 及其子目录严格只读，不运行会写入其中的构建或脚本，不继承该项目的发布路径。
- 用户要求先完成技术验证再正式开发，gate 记录在 `docs/technical-validation.md`。目标范围与验收见 `docs/plan.md`、`docs/acceptance-matrix.md`。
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
- 2026-10-13 用户要求先收敛到可交付版本。已发布 build `1b8f4e7`，交付分支 `release/delivery-20261013`，独立源码在本目录 `tmp/delivery-worktree`；基于已发布的 `5b578f1` 加入长任务与生产资料修复，未纳入研发中的新受载求解器。不要直接用研发 HEAD 覆盖此发布版。当前安装验收与样件见 `D:\XListCom\KaPluginUserApp\docs\delivery-verification.json` 和 `examples/delivery-mixed-stock-house-*`；复杂机构完整受载/生产验收仍未完成。
- 同日后续受载异常诊断修补已发布为 `ae148f9`，源码仍在 `tmp/delivery-worktree`。保留跨 Worker 的异常堆栈/阶段/已接受进度，3 项回归和新版生产 bundle 的正向 0.5 s / 1000 步通过；旧 bundle 短测 renderer 退出，原 `t.reduce` 根因尚未确认。用户要求本次只跑 0.5 s，不跑完整 12.5 s。当前证据见安装目录 `docs/mechanism-exception-hotfix.json`。不得把诊断改善说成已经修复原数值异常。
- 最新时长配置发布版为 `7d130fe`（同一交付分支）：生产受载默认正反每向 1 秒，可用 physics.mechanismLoadMode / mechanismDurationSec 配置并保存；报告明确区分按时段与完整周期。12 项相关回归、类型检查、打包与真实编译界面保存/MCP配置验证通过，证据为安装目录 docs/mechanism-duration-release.json。用户最新决定再次暂停 STATUS_ACCESS_VIOLATION 排查，先交付时长；没有发布试验中的任何 JS 引擎参数，也不能声称崩溃已修复。
