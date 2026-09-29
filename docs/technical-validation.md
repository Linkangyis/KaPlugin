# 技术验证门槛

状态：**通过**。2026-09-29，几何/数据、原生编译、MCP 协议、隐藏 WebView2 实际绘制均取得实测证据；从本记录之后开始正式产品开发。

## 已验证

1. 几何与数据：`node proof/geometry/verify.mjs`，主 Agent 于 2026-09-29T15:11Z 独立重跑，56 passed / 0 failed。
   - 带两个孔的薄板前后面积与挤出体积一致；封闭网格无开边、非流形边或退化三角形。
   - 贯穿孔的光线测试、64 个随机凹多边形、轮廓 winding 归一化均通过。
   - 自交、自接触、回折、零边长、非法数、越界孔、交叉/重叠/嵌套孔均拒绝。
   - 共边插舌 union、闭口及边缘开槽 difference 通过；会产生分离区域或删除整个零件的操作拒绝。
   - 任意世界姿态下检查完整插舌截面；中心对齐但角度错误的配合能够拒绝。
   - JSON/ZIP 保持 ID、数值、资源引用与图像字节 SHA256；缺图、图像损坏、路径逃逸拒绝。
   - 批处理成功只提交一次，失败完全回滚；过期 revision 拒绝，undo revision 单调增加。
2. Go 与 MCP：最小 Windows GUI 程序已编译和运行默认无窗口探针。官方 Go SDK 实际 STDIO 握手、枚举、正常/错误调用、EOF 退出共六项通过。
3. 架构：已完成只读审计，形成 `reference-architecture.md`。参考工程初始 617 个文件哈希保存在 `reference-baseline.json`。
4. 工程准备：本工程固定 Three.js 0.180.0、polygon-clipping 0.15.7、JSZip 3.10.1、Ajv 8.17.1，npm 安装成功；Go/CGO 工具链与依赖可用。

## 隐藏 WebView2 实测补充

独立隐藏窗口完成 JS→Go→JS 往返；WebGL2 clear/readPixels 读回 `[17,85,204,255]`，`glError=0`。程序自动正常退出，无可见窗口。GPU 为本机 NVIDIA RTX 4070 Laptop / ANGLE D3D11。实际证据在 `proof/native/evidence/render-probe.json`，不是仅检查已安装 Runtime 或编译成功。

## 证据位置

- `proof/geometry/evidence/results.json`
- `proof/geometry/evidence/roundtrip-project.kaproj`
- `proof/native/evidence/validation-summary.json`
- `proof/native/evidence/mcp-transcript.json`
- `docs/native-validation.md`

## 门槛与最终验收的区别

本阶段验证技术路线是否可行。正式编辑器仍需独立完成共享命令、UI 操作、MCP→本机队列→页面→文件全链路、导出教程、工程重开、真实窗口和关闭流程验收；不能把 proof 的通过次数替代产品完成。
