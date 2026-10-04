# ccx-writer-ts

原生 TypeScript / Node.js 实现 SVG → CMX / CCX 转换，移植自本仓库的 `Python/ccx-writer`。
运行时不调用 Python。默认输出保留 Python 字节兼容；可额外指定纸张宽高。

## 使用

本项目已构建，可直接使用现有 Node.js 运行，不需要其他转换软件。
修改源码后运行 `npm run build`。全新开发环境需要 Node.js 20+ 和 `npm ci` 安装项目依赖。

```powershell
# A3 横版：显式指定纸张宽高，默认毫米
node dist/cli.js input.svg output.cdr --page-width 420 --page-height 297

# 其他尺寸或单位
node dist/cli.js input.svg output.cdr --page-width 50 --page-height 40 --page-unit cm

# 从源 SVG 获取纸张尺寸
node dist/cli.js input.svg output.cdr --preserve-svg

# 与原 Python 输出逐字节兼容，不额外写纸张尺寸
node dist/cli.js input.svg output.cdr

# 未压缩 CMX1
node dist/cli.js input.svg output.cmx --page-width 420 --page-height 297
node dist/cli.js input.svg output.cdr --no-pack

# 原 Python 的 16 位模式、UniConvertor 兼容模式
node dist/cli.js input.svg output.cmx --cmx16
node dist/cli.js input.svg output.cmx --uc2-compat

# SVG 预处理
node dist/svgprep-cli.js input.svg prepared.svg
```

`.cdr` 默认写出压缩 CDRX；`.cmx` 默认不压缩。文件内容属于 CMX/CCX 交换格式，
并非现代 CorelDRAW ZIP/CDRM 原生文档。

## TypeScript API

```ts
import { convert, convertSvg, prepareSvg, type PageSize } from 'ccx-writer-ts';

convert('input.svg', 'output.cdr', {
  pageSize: { width: 420, height: 297, unit: 'mm' },
});

// 内存接口返回 Buffer；默认不压缩
const cdr = convertSvg(svgText, {
  pack: true,
  pageSize: { width: 420, height: 297 },
});

convert('input.svg', 'output.cdr', { preserveSvg: true });
convert('input.svg', 'output.cmx', { bits: 16, pack: false });
convert('input.svg', 'output.cmx', { uc2Compat: true });
const { svg, stats } = prepareSvg(svgText);
```

`convert` 为同步接口，返回输出路径。模块为 ESM，编译产物包含类型声明。
`uc2_compat` 可作为 `uc2Compat` 的别名。转换失败不会截断已有目标文件。

`pageSize` 规则：

- `width`、`height` 必须同时提供，且是有限正数。
- `unit` 支持 `mm`、`cm`、`in`、`pt`，默认 `mm`；CLI 也支持 `--page-width=420` 写法。
- 修改画布时保持图形物理尺寸、线宽和相对源画布左上角的位置，不自动缩放、居中或裁剪图形。
- 显式尺寸优先于 SVG 宽高，并启用纸张信息写出。
- 纸张选项只支持 32 位输出，不能与 `--cmx16` / `--uc2-compat` 同用。
- CMX 坐标单位为 0.0001 mm；纸张宽高量化一次。半单位的中心位置通过统一平移量化，
  最多偏移 0.00005 mm，不分别移动曲线控制点，不改变图形形状。

CLI 退出码：`0` 成功，`1` 转换失败，`2` 参数或格式范围错误，`3` 不支持的内容。

## 纸张尺寸与 CorelDRAW 兼容性修复

真正的纸张尺寸使用 **BeginPage tag 4**：

```text
04 0b 00 <width: i32 little-endian> <height: i32 little-endian>
```

宽高单位为 0.0001 mm。tag 1 与 `cont` 保存图形范围，图形范围不能代替纸张尺寸。
该布局已与 [Aspose 官方 CMX 示例](https://github.com/aspose-imaging/Aspose.Imaging-for-Java/tree/bcc55f8931aeb116fc6cd44f46ab3aa112384703/Examples/src/main/resources/CMX)
中的 A4 横竖版、75×75、50×50 和 60×40 mm 文件对照。
测试夹具保存原始页面指令、来源链接和样本 SHA256。

此前仅依据 libcdr 读取逻辑新增了原生椭圆指令 66。用户在 CorelDRAW 中实测该版本卡住，
而 Python 兼容文件可正常打开，因此已撤回该写法。所有圆/椭圆恢复为 Python 相同的
**PolyCurve 67**；没有默认或实验性入口继续输出指令 66。
这意味着圆沿用四段贝塞尔近似，不能宣称相对于数学圆零误差。

## 验证

```powershell
# 原生测试：Python 基准 SHA256、CLI、纸张参考样本和独立解码反例
npm test

# 开发阶段的 Python 差分测试
npm run test:parity

# 独立解码 A3 修复版：全部点、节点、样式、纸张尺寸
node test/cut-audit.mjs test/fixtures/CUT.svg outputs/CUT.A3.fixed.cdr outputs/CUT.A3.fixed.audit.json --require-preserved
```

`PYTHON` 环境变量可选择差分测试的 Python。参考实现位于 `../Python/ccx-writer`，没有修改。
默认模式主差分为 874 项：818 个完整文件字节相同、56 个错误类别相同。
另有 9,735 项几何对照、110 项前端对照和 72 项写出器对照。
比较压缩文件时比较完整字节，不只比较解压结果。
报告保存到 `test/.artifacts/parity-report.json`。

压缩固定使用 `pako@2.1.0`，以复现基准 Python 3.8.10 / zlib 1.2.11 的字节。
Node 自带的压缩实现曾产生不同字节，升级依赖必须重跑完整对照。

## CUT.svg 验收文件

- `outputs/CUT.A3.fixed.cdr`：纸张标签为 420×297 mm、恢复兼容曲线的修复版；用户已确认可以正常打开。
- `outputs/CUT.cdr`：与上述修复版相同的正式输出。
- `outputs/CUT.A3.fixed.cmx`：相同图形与纸张，未压缩。
- `outputs/CUT.python-compatible.cdr`：用户确认可以打开的 Python 字节兼容版。
- `outputs/CUT.A3.fixed.audit.json`：独立文件验收报告。

修复版的 10 条 PolyCurve 指令以及全部颜色、笔宽、线型资源，与 `CUT.python-compatible`
逐字节相同。两块切割件分别为 **244×100 mm**、**84×214 mm**；保留 17 个孔轮廓和 4 个圆形定位标记。
切割线为 `#d32d2d`、宽 0.1 mm；定位线为 `#111111`、宽 0.2 mm。
圆形沿用基准的贝塞尔曲线，采样测得最大径向偏差约 **0.000306 mm**。

二进制检查不能代替应用实际测试。本次已取得用户对修复版正常打开的确认；
其他 CorelDRAW 版本或不同输入仍需相应验证。

## 原版能力边界与许可

文字需先转曲；位图拒绝转换；渐变按平均颜色输出；透明度不保留。
虚线量化为线宽的整数倍；`svgprep` 移除剪切路径和蒙版。
只写小端；32 位不能拆开的单条复合曲线最多 7281 点，16 位最多 65535 点。
这些限制不因指定纸张尺寸而改变。

AGPL-3.0-or-later。保留上游 UniConvertor、Ihor E. Novikov 和 SharkFoto 的版权与来源信息。
详见 `LICENSE` 和 `NOTICE`。发布包包含 TypeScript 源码。
