# 齿轮与全板件机构 G0 技术验证

日期：2026-10-12。状态：**进行中**。板件制造、齿形、完整啮合区间、轴承自由度和理想传动已有通过证据；受载齿面物理求解尚未通过，不能将整个 G0 或完整玩具标为完成。当前没有新增正式编辑器界面或 MCP 工具，也没有将本阶段样片部署为成品功能。

## 1. 全板件约束已实际落地

`src/mechanics/board-components.ts` 直接生成现有 Part 和明确的 glue Joint。圆轴是逐层切割的圆盘，并非一个隐藏的三维圆柱。孔座是实际带孔的板件，挡圈有独立刀线与 BOM。层数必须为整数，总长由板厚乘层数得出；每件都指定实际 stockId。

`test/fixtures/mechanism-g0.ts` 的制造样片有 16 个真实板件：10 层 3 mm 轴片、两片端挡圈、两片孔座、一片底板和一片 20 齿齿轮。胶锚点在实际材料上，两侧面真正贴合；轴承孔座与转子之间没有胶接。现有严格工程导入与资源包重开保持全部板件、刀线、板材和胶接关系。

每件的三维挤出体积、真实轮廓面积乘板厚及凸分解面积相符；拼板覆盖所有 Part，BOM 逐件对应。AI 独立解码验证毫米尺寸、孔洞及一次半刀缝偏移。兼容 CDR 经独立 CMX/CCX 二进制解码核对轮廓；该证据不等同 CorelDRAW 实际打开认证。

制造样片输出由 `scripts/mechanism-g0-validation.ts` 生成到源码目录的 `tmp/mechanism-g0/<时间>/`。它包含工程包、BOM、按板材分组的 SVG/DXF/AI/兼容 CDR 刀线、三维预览及 validation.json，明确标记 `productionRelease:false`。这是技术样片，不是完整玩具生产包。

## 2. 已通过项目

| 门槛 | 结果与范围 | 证据 |
| --- | --- | --- |
| 真实外直齿轮 | 20/40/60 齿、模数 2，外径 44/84/124 mm；默认曲线分段误差界 0.01 mm；根切、尖齿、无效孔边距拒绝 | `src/mechanics/gear-profile.ts`、`test/gear-profile.test.ts` |
| 完整几何啮合区间 | 20↔40 中心距 60 mm、20↔60 中心距 80 mm，总侧隙 0.12 mm；两组各 255 个访问区间、128 个认证区间；全部重复齿周期无实体交叠 | `src/mechanics/continuous-rotation.ts`、`test/gear-profile.test.ts` |
| 连续性与反例 | 用真实边界最短距离减去区间旋转位移上界；薄障碍、错误相位、缩短中心距、填实轴孔失败；预算不足和零间隙未决不冒充通过 | `test/mechanism-continuous.test.ts` |
| 单轴物理自由度 | 15 板件、15 collider、161 凸单元，明确胶接后仅机架和转子两个刚体；转动副保留接触、一个输入电机，1 秒实际转角 6.22048 rad | `test/mechanism-bearing-physics.test.ts` |
| 实体孔壁与挡圈 | 移除理想转动副，真实孔壁将横移限制到约 0.19995 mm，真实挡圈将轴移限制到约 0.19954 mm；漏挡圈轴移 3.54310 mm；填孔穿模反例失败 | 同上 |
| 理想传动 | 两级 20→40、同轴 20→60 精确 6:1、输入输出同向，正反各 10 圈无累计漂移；完整姿态重复周期为 6 输入圈 | `src/mechanics/kinematics.ts`、`test/mechanism-motion.test.ts` |
| 曲柄滑块解析运动 | r=10 mm、l=40 mm，完整周期行程 20 mm；不可达、奇异、数值退化明确拒绝 | 同上 |
| 同源制造与保存 | 16 个 Part 逐件网格、凸分解、拼板、BOM、AI/CDR 毫米轮廓核对；JSON/ZIP 重开不丢板材与几何 | `test/gear-manufacturing.test.ts` |
| 浏览器实绘 | 16 个板件网格、10 层轴片，渲染不改源数据；截图已目视检查；浏览器、GPU 资源正常释放 | `scripts/mechanism-g0-validation.ts` |

完整齿周期认证先独立证明离散外轮廓的旋转齿周期。认证使用无孔实心轮廓作为带孔齿轮的材料超集；移除孔材料不会增加交叠。该证明只覆盖固定、平行轴的二维实体旋转，不覆盖机架移动、非平行轴或任意三维连杆扫掠。

0.01 mm 是曲线到刀线多边形的误差界，不是声称切割设备具有该精度。基圆以下采用明确的径向非工作根段，不是工业滚刀齿根，也不证明木料强度。

轴承物理试验声明机架被台钳夹持、零重力，用于隔离自由度与真实孔壁/挡圈接触。理想转动副自身约束五个自由度，所以另外做了移除关节的实接触反例。它不代表整套玩具自由落地、胶水强度、磨损或效率验收。

## 3. 尚未通过：实际齿面受载动力学

`scripts/mechanism-gear-contact-probe.ts` 使用 32 个真实板件、四个明确刚体，只对输入转轴施加有限虚拟驱动，输出完全依靠真实齿面接触。接触保持启用；所有 world 在 finally 释放。采样的独立实体复核与逐积分步的接触距离分别报告，没有用末态或平均齿比代替全过程可靠性。

| 单参数诊断 | 实际输入转角 rad | 最大 Rapier 接触穿透 mm | 结论 |
| --- | ---: | ---: | --- |
| 60 rpm、dt=1/480、增益 100 | 1.8047 | 0.38093 | 卡住，独立材料检查也检出交叠 |
| 仅 dt 改为 1/960 | 1.1558 | 0.39080 | 更差，不能用提高精度放行 |
| 仅输入降低到 6 rpm | 0.27939 | 0.06907 | 仍卡住 |
| 低速仅摩擦改为 0 | 0.28016 | 0.05289 | 仍卡住，不能解释为木材摩擦自锁 |
| 基线仅电机增益降为 1 | 0.58583 | 1.45596 | 仍卡住，独立材料峰值 0.86979 mm |

轴心漂移远小于上述材料穿透；末态穿模为零的个别结果也不能消除过程失败。凸 Mesh 与凸 Hull 的体积对照没有证明凸包构造是主因。提高接触频率的一次进程异常退出没有可解释报告，未记为成功，也不用于推断根因。

独立 `scripts/mechanism-contact-geometry-audit.ts` 用峰值真实位姿审计：6 rpm / 零摩擦的相位误差约 +0.002764 rad，材料交叠 0.040365 mm²；同一输入角的名义传动相位交叠为零。最深接触点及法线位于真实渐开线外齿面，不能归因于该峰值的内部凸分解切面。

接触诊断测试验证分离的输出轮不被暗中驱动、穿透与驱动卡住会被如实报告。**诊断测试通过不等于实际齿轮传动物理通过。**电机启动与速度追踪单列，不将恒速目标角度当作实际测量。

当前继续验证固定平行轴的真实边界硬接触与角向冲量路线。仍读取真实 Part 轮廓、孔洞和惯量，仅给输入施加有限力矩；不允许读取齿比强制设置各轮角度来冒充物理传力。新路线未通过前，本项保持未通过。

## 4. 验证命令与后续接入

2026-10-12 已运行以下范围：54 个测试通过、0 失败，`npm run build` 通过。54 项包括真实性与失败报告测试；不表示整套 G0 已通过。

```powershell
npx tsx --test --test-concurrency=4 test/gear-profile.test.ts test/mechanism-motion.test.ts test/mechanism-continuous.test.ts test/mechanism-bearing-physics.test.ts test/gear-manufacturing.test.ts test/mechanism-gear-contact.test.ts test/illustrator-cut.test.ts test/coreldraw-cut.test.ts
npm run build
npx tsx scripts/mechanism-g0-validation.ts
```

正式持久化、共享 UI/MCP 命令、运行态和生产规则接入契约在 `gear-domain-contract.md`。全板件实物试切与标定表在 `gear-prototype-calibration.md`。完整样件仍按 `gear-mechanism-design.md` 和 `gear-mechanism-acceptance.md` 开发，工作目录限定本工程，参考 Ht 工程保持只读。
