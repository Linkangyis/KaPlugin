# G1 全板件机构开发记录

状态：开发中，尚未部署为最终版本。受载物理、G2 扩展及最终生产放行仍未完成。

## 已实现的材料与编辑能力

全部构造使用现有 `Part.outline / holes / thickness / stockId`。齿轮、叠片轴、孔座、轮毂、垫片、挡圈、方芯圆套销、曲柄、双孔连杆和防抬滑轨都有真实逐片刀模、板材和胶接记录。没有无法进入 BOM 的隐藏轴、圆棒、金属轴承或螺钉。各生成器可使用默认或指定板材，并按实际厚度与材料桥宽展开。

新增 55 个机构领域工具共用 `EditorEngine` 事务、锁定检查、稳定 ID、预期版本和撤销。阶段别名只允许已注册的命名输出，例如 `{$ref:"axle.partIds"}`、`{$ref:"axle.bodyId"}`；不允许任意对象路径或数组索引。整刚体/整机构变换不拆开生成模组或跨边界连接。

参数轮廓保存 SHA-256。实际保存轮廓的微小修改仍会改变摘要；跨 JS 引擎重新生成的名义轮廓只接受严格点序/拓扑下、至多 1e-10 mm 的浮点舍入差。解除关联允许人工修改刀模，但来源配方不会被当作已验证材料。

主应用已接深灰机构面板、透明可拖参数窗、实时二维刀模和真实 Three.js 预览、运转/暂停/复位。运行时只改变已有场景组姿态，未改制造坐标或历史；暂停和隐藏窗口不运行动画轮询。恢复遇未知机构版本时保留原恢复数据，禁止空工程覆盖，并明确要求当前工作保存到工程文件。

## 107 板件参考样件

`src/io/gear-demo.ts` 通过 19 个真实领域阶段建立样件：3 mm 主结构与 1 mm 垫片分别使用独立板材。

| 项目 | 实现值 |
| --- | --- |
| 输入与输出 | 20→40、同轴 20→60，两级 6:1 |
| 理想参考转速 | 60 / -30 / 10 rpm |
| 曲柄 / 连杆 | 10 / 40 mm |
| 滑块行程 | 20 mm，真实导轨坐标 -20 至 0 |
| 实际板件 | 107 片，含全部轴层、销芯、套环和挡圈 |
| 装配资料 | 28 步，107 片各出现一次 |

构造检查纠正了曲柄销孔内的错误胶点、跨孔座厚度的轴层引用以及挡圈限制方向。路径检查还检出了先装立板会挡住 60 齿轮的问题：现在先装齿轮，再装立板，不通过放宽碰撞判据掩盖错误。

软件证据：初态实体无穿模；实际构造通过；明确转动/滑动/啮合图将产品连成一个组件，运动边保持非刚性；28 步连续直线装入路径通过；分板拼版和 BOM 覆盖全部真实片件；JSON/工程包保留完整机构数据。

正反各完整 6 输入圈的几何证明覆盖 5481 对板件。证明使用同刚体相对姿态、不变轴向层、全周期包络、真实销孔、滑轨全行程及齿形连续区间；没有用开始/末态或稀疏截图冒充连续通过。薄障碍、初始胶接穿模、错齿相位、歪轴、计算预算耗尽和取消都有反例。此证据不包含力矩、摩擦、木料/胶水强度或自由世界稳定性。

## MCP 工作流

先读取 `kap_scene_query` 和 `kap_mechanism_query_graph`，再按板材→机架→轴→齿轮→输出机构分阶段操作。新建构件后读取 `kap_board_mechanism_module_get` 的真实接口；引用实际孔、叠片与挡圈建立 `kap_motion_joint_create`，不能把模型名称或分组当作固定证据。

```json
{
  "projectId": "读取所得工程ID",
  "expectedRevision": 12,
  "label": "建立真实轴层",
  "commands": [
    {
      "name": "kap_board_mechanism_module_create",
      "as": "axle",
      "args": {
        "name": "输出轴",
        "recipe": {"type":"shaft-stack","stockId":"已建板材ID","diameterMm":12,"discCount":10,"collarDiameterMm":20},
        "position": [60,78,0],
        "createBodies": true
      }
    },
    {
      "name": "kap_shaft_create",
      "as": "outputShaft",
      "args": {
        "name": "输出轴线",
        "bodyId": {"$ref":"axle.bodyId"},
        "axis": {"originMm":[0,0,13.5],"axisUnit":[0,0,1],"zeroDirectionUnit":[1,0,0]},
        "journalPartIds": {"$ref":"axle.journalPartIds"},
        "collarPartIds": {"$ref":"axle.collarPartIds"},
        "corePartIds": [],
        "hubPartIds": [],
        "initialAngleRad": 0
      }
    }
  ]
}
```

上述局部轴原点只适用于示例的 10×3 mm 对称叠轴及其首片基准；通用模型应从接口和实际基准板件推导，不能硬编码套用。

`kap_mechanism_sample` 使用与 UI 相同的真实运行时；`partIds` 可请求指定片件姿态，不默认返回每片每帧。`inputAngleDeltaRad` 相对设计初态。

`kap_mechanism_check` 默认 `stage:"full-cycle", background:true`，立即返回任务 ID。`stage:"construction"` 可以先检查构造；随后用 `kap_mechanism_check_status` 查询，明确 `includeReport:true` 获取证据，`kap_mechanism_check_cancel` 终止 Worker。取消、预算不足和旧 revision 均不能放行。任务复用右下角进度组件，状态查询不复制工程贴图。

## 后续工作与验证边界

继续完成输入有限力矩、真实多齿面同时接触、连杆/滑块质量与销孔约束耦合、机架落地支撑及完整物理账本。完成后接生产门禁；当前不能用旧静态“大位移”判据判断正常运转构件，也不能用理想几何通过替代受载结果。

机构图片/视频、完整可视化和 MCP 播放控制继续整合。G2 的齿条、内齿圈/行星、凸轮及更多连杆仍须逐项材料、运动和生产验收。

本机 PATH 的 Node 24.9.0 出现了 V8 原生优化器错误，连 TypeScript 检查也发生过异常。开发验证改用已安装的 Codex Node 24.19.0，并保留真实 Edge 浏览器测试；不修改系统 PATH 或模型数值来掩盖此问题。实物打样记录仍为空，参见 `gear-prototype-calibration.md`，不能声称实物通过。
