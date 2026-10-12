# 齿轮机构接入领域契约（G1 前设计）

日期：2026-10-12。状态：接入契约建议，尚未改动 core、保存格式、渲染或生产放行逻辑。以现有代码审计结果和 `gear-mechanism-design.md` 为依据；只有 G0 技术门槛通过后才接入。所有实体仍是已有 Part，本文中的轴、刚体和约束均不生成第二套隐藏实体。

## 1. 审计结果与接入边界

| 现有位置 | 当前行为 | 接入要求 |
| --- | --- | --- |
| `src/core/types.ts` / `schema.ts` | Project 总版本为 1；所有对象严格拒绝额外字段 | 新增可选 mechanics，不出现该字段就是空机构的旧工程；不得改变旧 Part 的毫米和 XYZ 度制 |
| `src/core/validation.ts` | 全工程 ID 唯一性只覆盖现有对象；不认识机构引用 | 全部新实体加入 ID、引用、唯一成员和坐标校验；保存结构合法与机构可生产分别检查 |
| `src/core/engine.ts` | 同一个串行事务队列；clone 后统一 validate/commit；stage 只映射单个新 ID | 新 handler 在同一事务执行；扩展 creator registry、紧凑结果与明确命名的输出引用；保留原子失败、revision、锁定与一次 undo |
| `src/io/project.ts` | ZIP/JSON 保存整个 Project，没有专门迁移；导入的结构校验实际在 engine | 全 JSON/ZIP/恢复/导入入口统一做 mechanics 版本及功能能力检查，不构造一个丢字段的旧 Project |
| `src/render/scene.ts` | update 从 samplePartPose 读取装配姿态；缓存网格和贴图 | 新运行态提供器直接给同一批 group 设置变换，不每帧 updateProject、复制 Project 或写历史 |
| `src/physics/glue-groups.ts` | tab-slot 名称/备注出现“贯穿/承力插接”会合并刚体 | 新机构禁用文字推断；旧记录保留来源并报未核验警告，不暗改旧工程或给齿轮硬焊 |
| `src/manufacturing/connection-inspection.ts` | 只承认胶接/插接/半插；连接必须几何接触 | 引入真实轴承、滑轨和销接证据；合理游隙不是“无连接”；仅分组、名字或啮合公式不能代替连接 |
| `src/manufacturing/preflight.ts` / `export-production.ts` | valid 必须依赖旧 gravity physics.passed；导出读取非空 physics | 机构采用专门的稳定、允许自由度偏差及完整周期检查；同时保留旧工程 gravity 分支和真实报告文件 |

注意现有 `ringSchema.maxItems=10000`、生成器计算上限、旧物理时长参数不能被偷偷当成新机构的“全周期检查已完成”。能力不足或资源不足应明确未完成，支持取消；不能删齿、降精度或只查末态来放行。

## 2. 持久化接口建议

以下为 G1 最小严格接口。约束数学使用带 Rad 后缀的弧度，板件已有 rotation 继续使用 XYZ 度。Frame 的局部坐标相对 body.referencePartId 的**设计**矩阵；运行时矩阵不回写此基准。

```ts
// core/types.ts: 仅添加 mechanics?: MechanicsData
// 总 schemaVersion 继续保持 1。
type Quaternion = [number, number, number, number]; // x,y,z,w；仅运行态
type MechanicsFeature =
  | 'external-spur' | 'board-shaft' | 'slider-crank'
  | 'rack-pinion' | 'internal-spur' | 'planetary' | 'cam-follower' | 'linkage';

interface MechanicsData {
  schemaVersion: 1;
  requiredFeatures: MechanicsFeature[];
  bodies: BoardBody[];
  shafts: BoardShaft[];
  gears: ExternalSpurGear[];
  meshes: ExternalGearMeshRecord[];
  motionJoints: MotionJointRecord[];
  drives: RevoluteDrive[];
  sliderCranks: SliderCrankRecord[];
  mechanisms: MechanismRecord[];
  generatedModules: GeneratedBoardModule[];
  migrationWarnings: LegacyConnectionWarning[];
}

interface BoardBody {
  id: string;
  name: string;
  partIds: string[];             // 所有成员均为现有真实 Part；全项目不重复归属
  referencePartId: string;       // 必须属于 partIds
  role: 'frame' | 'rotor' | 'link' | 'slider';
  fixedSourceJointIds: string[]; // G1 内部刚性连接须由有效现有 glue Joint 证明
}

interface LocalAxisFrame {
  originMm: Vec3;
  axisUnit: Vec3;                // 有限、非零、单位向量
  zeroDirectionUnit: Vec3;       // 单位向量，垂直于 axisUnit；确定角度零位
}

interface BoardShaft {
  id: string;
  name: string;
  bodyId: string;
  axis: LocalAxisFrame;          // 相对 body.referencePartId 的设计矩阵
  journalPartIds: string[];      // 真正组成圆轴外表面的逐片 Part
  corePartIds: string[];         // 若无定位芯则为空，不得虚构不可切圆棒
  hubPartIds: string[];
  collarPartIds: string[];
  initialAngleRad: number;
}

interface GenerationStamp {
  generatorVersion: string;      // G0 当前版本 spur-involute-radial-relief/1
  geometryDigest: string;        // outline-snapshot-sha256-v1，64 位小写十六进制
  recipeDigest: string;          // recipe-sha256-v1，含完整默认值和生成器版本
  attachment: 'parametric' | 'detached';
}

interface ExternalSpurGear {
  id: string;
  name: string;
  type: 'external-spur';
  partId: string;                // 唯一真实齿轮板件；叠片每片有自己的 ID 与 BOM
  shaftId: string | null;        // 草稿允许未绑定；预览、运行、生产前必须绑定
  phaseRad: number;              // 刀模本地零齿相对轴角度零位的固定取向
  parameters: Required<SpurGearParameters>; // 复用已验证生成器，默认值必须展开
  generation: GenerationStamp;
}

interface ExternalGearMeshRecord {
  id: string;
  name: string;
  type: 'external';
  gearAId: string;
  gearBId: string;
  phaseSumRad: number;           // zA*θA+zB*θB 的初始约束，mod 2π
  // 中心距、轴平行度与齿宽重叠从 Part 的实际设计矩阵派生，不缓存为真源。
  // 齿侧隙来自双方真实 parameters.backlashMm，禁止额外再减一次齿厚。
}

interface MotionJointBase {
  id: string;
  name: string;
  bodyAId: string;
  bodyBId: string;
  anchorAmm: Vec3;               // 分别在两 body referencePart 的局部坐标
  anchorBmm: Vec3;
}

interface FixedMotionJoint extends MotionJointBase {
  type: 'fixed';
  sourceJointIds: string[];      // G1 仅有效 glue；不允许空证据或名称推断
}

interface BearingSeat {
  supportPartId: string;         // 属于支撑 body
  holeIndex: number;             // 实际 Part.holes 的合法索引
  journalPartIds: string[];      // 属于转动 body；确实穿过该支撑孔
  radialClearanceMm: number;     // 标明径向间隙，不与直径差、刀缝混淆
}

interface AxialStopPair {
  direction: 'negative' | 'positive';
  movingPartId: string;
  supportPartId: string;
  allowanceMm: number;
}

interface RevoluteMotionJoint extends MotionJointBase {
  type: 'revolute';
  axisAUnit: Vec3;
  axisBUnit: Vec3;
  limitsRad: [number, number] | null; // null 为允许完整转动
  bearingSeats: BearingSeat[];
  axialStops: AxialStopPair[];    // 生产验收必须证明两个方向的真实挡圈/止推结构
}

interface PrismaticMotionJoint extends MotionJointBase {
  type: 'prismatic';
  axisAUnit: Vec3;
  axisBUnit: Vec3;
  limitsMm: [number, number];
  guidePartIds: string[];        // 真实导轨及限位板；成员归属和几何均须验证
  movingPartIds: string[];
  runningClearanceMm: number;
}

type MotionJointRecord = FixedMotionJoint | RevoluteMotionJoint | PrismaticMotionJoint;

interface RevoluteDrive {
  id: string;
  name: string;
  type: 'revolute-velocity';
  shaftId: string;
  jointId: string;               // 必须对应该轴可转的 revolute 副
  angularVelocityRadPerSec: number;
  torqueLimitNmm: number;        // 手摇模拟条件，不是凭空的无限扭矩或承载证明
}

interface SliderCrankRecord {
  id: string;
  name: string;
  crankShaftId: string;
  rodBodyId: string;
  sliderBodyId: string;
  crankPinJointId: string;
  sliderPinJointId: string;
  sliderGuideJointId: string;
  crankRadiusMm: number;
  rodLengthMm: number;
  offsetMm: number;
  branch: 'positive' | 'negative';
  // r/l/e 不只作为动画参数：须与三个关节锚点和真实销孔中心相符。
}

interface MechanismRecord {
  id: string;
  name: string;
  bodyIds: string[];
  shaftIds: string[];
  gearIds: string[];
  meshIds: string[];
  motionJointIds: string[];
  driveIds: string[];
  sliderCrankIds: string[];
  generatedModuleIds: string[];
  frameBodyIds: string[];         // frame 依然是可落地的实体，不默认固定到世界
}

type BoardModuleRecipe =
  | { type: 'shaft-stack'; diameterMm: number; discCount: number; stockId: string | null }
  | { type: 'bearing-support'; widthMm: number; heightMm: number; boreDiameterMm: number; stockId: string | null }
  | { type: 'ring'; purpose: 'hub' | 'washer' | 'collar'; outerDiameterMm: number; boreDiameterMm: number; stockId: string | null }
  | { type: 'crank'; radiusMm: number; armWidthMm: number; hubBoreDiameterMm: number; pinHoleDiameterMm: number; stockId: string | null }
  | { type: 'connecting-rod'; pinDistanceMm: number; widthMm: number; pinHoleDiameterMm: number; stockId: string | null }
  | { type: 'slider-guide'; travelMm: number; sliderWidthMm: number; sliderLengthMm: number; railWidthMm: number; clearanceMm: number; stockId: string | null };

interface GeneratedBoardModule {
  id: string;
  name: string;
  recipe: BoardModuleRecipe;      // 各 type 用注册的严格 schema，不使用任意 JS/any 配方
  partIds: string[];
  sourceJointIds: string[];       // 展开时一并建立的胶接或明确真实插接
  generatorVersion: string;
  partGeometryDigests: { partId: string; geometryDigest: string }[];
  attachment: 'parametric' | 'detached';
}

interface LegacyConnectionWarning {
  jointId: string;
  code: 'LEGACY_NAME_BASED_LOCK';
  source: 'glue-groups-name-rule';
  originalJointDigest: string;
  confirmationSourceDigest: string | null; // 确认时 Joint、相关 Part 几何/位姿和替代关系
  state: 'unreviewed' | 'confirmed-contact' | 'replaced-explicitly';
  replacementMotionJointId: string | null;
}
```

此结构没有把 body.partIds、shaft.journalPartIds 或 mechanism.bodyIds 当作实物固定的证据。body 内所有多片成员必须通过有效胶接连通；只有通过几何核验的 fixed 副才合并两个 body。单片 body 不需要胶接。明确保留胶水固化假设。G1 若要支持无胶键接，先扩展固定构造 schema 和真实几何验证，再增加枚举；不能随意写一个 `fixed` 记录就模拟为焊死。

轴孔取向与 phase 必须从真实齿轮 Part、axis 和 zeroDirection 共同核验。Part 本身的设计矩阵决定起始摆放；phase 与 initialAngle 只是角度关系的零位定义，不能重复旋转模型一次。由 kinematics 编译器产生的 ratio 和 fullPoseRepeatInputTurns 是派生值，不持久化为结构真源。

GeneratedBoardModule 的 recipe 只是生成器的最小参数。装配位置、内置定位芯、销轴、垫片等增加时应扩展严格类型或由独立模组组成；生成器必须返回全部 Part/Joint ID，不能只返回一个虚拟“轴模块”。每个叠片的 thickness 与实际 stock 匹配；总轴长由各实际 thickness 累加。

## 3. Schema、兼容和能力拒绝

1. `projectSchema.properties.mechanics = mechanicsSchema`，保持它为可选；mechanics 内采用 `additionalProperties:false`，数组 ID 去重，有限数值、向量、引用与判别联合分别校验。顶层 required 保持旧值，不把 mechanics 加进 required。
2. 加载时先检查 mechanics.schemaVersion 和 requiredFeatures，再执行结构校验。不支持的版本报 `UNSUPPORTED_MECHANICS_VERSION`；缺少功能 handler 报 `UNSUPPORTED_MECHANICS_FEATURE`，列出实际缺项。还要从实际实体判别类型派生所需功能，检查 requiredFeatures 完整，防止删除功能标记绕过拒绝。不能删除未知数组、默认为空或只留下漂亮预览。
3. 新客户端的 JSON、ZIP、hydrate、完整数据 import、历史恢复和 crash recovery 都走同一边界。旧客户端原来的严格 Project schema 应拒绝 mechanics 字段；ZIP 补充 `requirements.json` 给用户说明最低客户端功能，不依赖旧程序会读取此文件。
4. 旧工程读取不改变轮廓、ID、revision、贴图、板材或 joint。不含 mechanics 时读 helper 返回只读空集合，不自动填字段导致 dirty。用户首次执行机构写命令才创建完整空 MechanicsData。
5. 创建草稿允许 shaftId:null、零驱动及未连接实体；`validateProject` 只阻止无效引用、重复 ID、坏轮廓和不合法数据。运行/生产就绪检查再拒绝未绑定、无驱动、过约束或欠约束，避免 AI 第一阶段建零件时无法提交。
6. G2 的字段不提前装成已支持。后续通过版本明确的判别联合扩展 Gear 为 external/internal/rack，Mesh 为 external/internal/rack/planetary，Linkage 为 slider-crank/cam/linkage。轮架 body/shaft 与含 carrier 的方程属于新约束，不调用 compileGearTrain 的固定中心公式。G1 capabilities 只列实际实现并测试的功能；未知 type 即拒绝。

## 4. 轮廓摘要与参数关联

采用稳定 JSON 的 **SHA-256**，不是普通 JSON 字符串的无版本散列，也不使用短随机 ID 当作几何摘要。

`outline-snapshot-sha256-v1` 的准确载荷为固定键顺序的 `{digestVersion:1,units:'mm',outline:part.outline,holes:part.holes,thicknessMm:part.thickness}`。必须在 normalizeProfile 后读取实际保存的 Part。所有数值先要求有限，`-0` 标准化为 0；**不按 0.01 mm 四舍五入**，避免微小但真实的刀线变动被摘要掩盖。保留实际顶点及孔顺序，表示“该轮廓快照”，即使等价轮廓重新排序也要求重新确认关联，不能假设另一份轮廓仍等于参数生成结果。

`recipe-sha256-v1` 包括 type、完整展开的默认参数、generatorVersion；嵌套对象键按字典顺序排列，数组保持顺序。geometryDigest 不包括名称、贴图、板材 ID 或位姿；这些分别纳入制造/运行报告的 projectId、revision 与完整 sourceDigest。厚度进入几何摘要，板材同步改厚也须重新确认生成模组。

摘要属于一致性标记，不能只相信导入 JSON 中填的摘要。读取/应用/生产时重新计算当前实际轮廓，并按当前支持的同版本生成器核对名义轮廓和配方；生成器不同或轮廓不同报 `GENERATOR_VERSION_UNSUPPORTED` / `GENERATED_PROFILE_MISMATCH`。无法重新核验不放行。

WebCrypto 可在几何 Worker 异步生成摘要。生成发生在同一个领域队列的操作内，最后一次原子 commit 前必须重新核对 revision、引用、锁和实际完整结果。若将生成放到队列外，则用内部可信准备记录保存 sourceRevision/requestId；公开接口不接受调用方伪造的 prepared geometry。现有 execute 已返回 Promise；将 run/mutate 及 stage 子命令正确 await 是可行接法，严禁先 commit 空形状再异步补齿。

## 5. 手改、复制、变换、板材与删除

所有轮廓入口须统一调用生成关联守卫，范围包括 part_update.outline/holes、part_resize、全部 profile_*、孔槽、布尔以及导入替换。不能只拦截齿轮参数页。

- 默认拒绝修改仍 parametric 的几何，报 `PARAMETRIC_PROFILE_EDIT_REQUIRES_DETACH`。UI 展示“改配方 / 解除参数关联后编辑”；MCP 可在同一 stage 先 gear_detach，再 profile_*. 已明确解除后不再把该实体当作已验证参数齿轮，原 recipe 留作 detached 来源记录，不用于宣称正确啮合。
- gear_update 从参数原子重建同一 partId 的 outline/holes、配方、摘要；实际 gear phase、轴孔与固定面重新核验，失效检查缓存和排版。修改不能扩写到 locked Part。
- 修改位姿不解除轮廓配方，但使啮合、关节、同轴、运动包络与全周期报告失效。机制整体变换应一并变换其所有 Part，axis 的局部坐标维持不变；只移动单片须检出 body 刚性装配不一致。
- part_duplicate 默认复制普通板件几何，不把副本偷偷挂回原 shaft/body。可保留 detached 来源。机制 duplicate 使用完整映射，复制并重写所有内部引用；外部连接默认不复制并返回 externalReferences。普通 module_duplicate 不能在不知情时复制机构逻辑。
- stock_assign/update 现有默认同步 thickness 会影响轴叠长、孔承配合与摘要。对仍 parametric 的多片模组先拒绝并提示 regenerate/detach，而非更新少数板件留下失配结构；改变外观 material 不改变物理配方。
- 普通 Part/Joint 删除默认检查机构引用后拒绝 `MECHANICS_REFERENCE_IN_USE`，返回紧凑引用位置。用户用显式 detach/delete 命令解除关系或指定完整依赖闭包后，再一次原子删除；不要沿用现有 removePart 的局部清理留下 shaft、drive、bearing holeIndex 悬空。
- 删除 gear 不自动删物理 Part；默认仅删除配方/关系，或调用明确 `deleteParts:true` 才删关联板件。锁定的任何受影响成员让整笔失败。删除 shaft/body/mechanism 类似区分逻辑和实体；删除并不意味着可以无条件删别人共用的 frame。

必须完整检查：Part ← gear.partId/body.partIds/referencePartId/shaft 的全部片件数组/各 bearingSeat、axialStop、prismatic guide/生成模组/旧 Joint/装配 Step/Layout；Body ← shaft/motion joint/sliderCrank/mechanism；Shaft ← gear/drive/sliderCrank/mechanism；Gear ← mesh/mechanism；MotionJoint ← drive/sliderCrank/mechanism/migration warning；Joint ← body.fixedSourceJointIds/fixed.sourceJointIds/generatedModule.sourceJointIds/legacy warning。孔的增删/排序也要校验全部 holeIndex，不能把原轴承孔悄悄改指向另一个孔。

Stock 还被所有 BoardModuleRecipe.stockId 引用。stock_delete 的 replacementStockId 不能只重分配 Part 而留下旧配方；须同步合法配方、重新生成受影响模组或明确解除关联，仍按所有受影响片件的锁定状态原子拒绝。Diagnostic 建议添加可选 mechanismId/bodyId/shaftId/gearId/motionJointId/driveId/generatedModuleId/timeSec 字段，让 UI 与 MCP 定位同一实体；普通 Part、Joint 字段保持兼容。

## 6. 事务和 stage 别名

创建工具全部返回 `{id, ...}`，ID 全项目唯一，包括 mechanics 数组中的实体。替换当前 creator 正则为显式注册的 `createsEntity`/`outputRefs` 元数据，加入 gear、shaft、body、motion_joint、drive、mechanism、gear_mesh、slider_crank 和 board_mechanism_module 的实际创建 handler。工具目录、参数 schema 和 dispatch 必须从同一 registry 生成；没有 handler 的名称不进 capabilities。

保留现有 `{$ref:'alias'}` / `{$ref:'alias.id'}`。生成器返回的多件实体不能只给 root ID：建议 command 新增 `asOutputs:{ gearPart:'partId', shaftBody:'bodyId' }`，路径仅允许工具注册的**固定命名输出**，返回值必须是实际 string ID；不能开放任意对象路径或把大数组/贴图放入别名。多片输出在阶段结果以 partIds 加角色列表返回，下阶段明确读取/使用其 ID，或按注册输出给 journalFirst、supportLeft 等稳定角色命名。此扩展不改变原 `$ref` 的字符串格式。

每个子命令先解析前序别名，再验证其完整 schema，引用创建出的 draft 实体，检查原 project revision 和全部受影响锁，最后整体 validate/commit。支持 gear_create → 真实 Part → body/shaft → mesh 的顺序引用；后序或不存在别名仍拒绝。若第 N 条失败，已经计算的几何、ID 和 Part 均不进入 project，所有临时 Worker 资源释放。

compactCommandResult 要保留已注册 ID、partIds、changedPartIds、deletedPartIds、affectedMechanicsIds、角色输出和 invalidatedChecks，避免返回完整轮廓/贴图。模型第一层真实出现后才能进入下一阶段，不能让 AI 通过一次整包 import 冒充逐层搭建。

## 7. 运行态与输出

```ts
interface MechanismPlaybackState {
  projectId: string;
  mechanismId: string | null;
  poseMode: 'assembly' | 'mechanism';
  playing: boolean;
  timeSec: number;
  speed: number;
}

interface RuntimePartPose {
  positionMm: Vec3;
  quaternion: Quaternion;
  visible: boolean;
}

interface RuntimePoseFrame {
  projectId: string;
  sourceRevision: number;
  mechanismId: string;
  timeSec: number;
  model: 'ideal-kinematics' | 'contact-physics';
  poses: ReadonlyMap<string, RuntimePartPose>;
}
```

playbackState 和 RuntimePoseFrame 是暂态，不加入 Project；保存只保存结构/驱动设定，取消/关闭/切工程/undo/模型变更清理运行帧。应用程序状态是否恢复时间光标可单独保存，不能当制造坐标。sourceRevision 不匹配则停止播放并重新编译。

编译一次计算每个 body 的参考矩阵与 Part 相对矩阵。转动时绕真实 shaft axis 生成 body delta，滑动时沿真实轴线平移；所有成员使用 `M_runtime = M_body_delta * M_part_design`。连杆用两实际销孔中心确定刚体姿态，不做缩放补长度。采样返回 quaternion，避免逐帧欧拉角折返和重复转换；core 中保存的 XYZ 度矩阵保持不动。

RenderAssembly.update 接收可选 runtime provider。assembly 与 mechanism 模式互斥，不再把装配 explosion 叠加到正在啮合的齿轮。2D 刀模和拼板一直显示名义轮廓/设计数据，机制运动视图另显角度、rpm、轨迹；渲染循环按现有需求刷新，暂停后零持续循环，不重建 geometry/material/asset。预览图和视频显式接受 poseMode、mechanismId、timeSec，用同一采样器；输出镜头不修改当前编辑器状态。

## 8. 连接、制造与物理放行

“连接图”和“刚体图”是两张图。真实轴承、滑轨及销接进入装配连通图，却保留运动自由度；固定连接才合并刚体；gear mesh 只约束传动关系和接触，不把两轮焊为一体。每个 body 成员经固定证据连通后，body 之间通过有效 MotionJoint 接入机架。Mesh 不能独自证明悬空齿轮有轴支撑。

轴承连接要检查实际孔、圆轴外表面、孔轴同轴、轴穿过支撑厚度、径向游隙、叠片接缝、两向止推及轴与轮毂固定。轴承中心本来位于空孔，不能套用胶锚点“必须在材料内”检查。因设计游隙当前瞬时没有接触时，按完整封闭配合几何验证连接；不能强制材料重叠来满足旧 contact 布尔。滑轨同样检查轨槽和可移动空间的真实轮廓，不因 formula 存在就认为连接有效。

只对通过校验且显式声明的 motion body 使用允许 DOF 判断。转轴记录锚点位移、轴线倾斜、轴向窜动和径向偏离；滑块记录偏离导轨、越限及非允许转动；机架/普通未纳入机构的 Parts 继续检查非计划掉落和稳定性。齿轮预期的 60° 转动或滑块 20 mm 行程不触发旧 5 mm/15° 错误，但也不免除穿模、飞离轴承和机架整体下落。不能简单把整项目的位移阈值调大或 disable。

生产预检增加结构/生成器一致性、固定与轴承支撑、齿轮配对、机构 DOF/闭环、完整周期扫掠、真实物理条件、机架稳定和标定状态。运行报告必须明确 model 与验证范围。理想解析运动学的通过不能填进 contact-physics.passed。物理未完成、取消、接触失真及完整周期覆盖不足都不当通过；切片资源预算不等于模型数量放行上限。

完整重复周期从精确齿比推导，并包含非对称轴芯、曲柄、连杆、滑块等回到初始姿态的要求。G0 外齿复合 20→40/20→60 为 6 输入圈，r10/l40 滑块行程解析为 20 mm；碰撞仍需连续扫掠或带误差界的区间证明。稀疏采样或起末两张图不得宣称覆盖全周期。

无 mechanics 的旧项目保持现有 preflight/physics 文件和行为。新项目在 ProductionReport 中加入 mechanics 报告并按实际检查项联合放行；不要在 export-production.ts 用一份虚构旧 PhysicsReport 满足非空断言。生产 ZIP 除既有 stock 分目录文件，还输出 mechanics-definition.json、mechanics-report.json、真实物理报告、全板件 BOM、胶面/固化和轴承留空说明、装配步骤、运转范围与标定片。每个叠片、销和挡圈都参与当前按 stock 的拼板与刀线，不开绕过此体系的专用几何出口。

## 9. 旧名称硬锁迁移

旧工程无 mechanics 时在读取/诊断报告中识别原规则命中的 Joint，告知“旧版本按名称推断刚性锁定，实际自由度待核验”。单纯读取不能写入 warning 数组或更新 revision。首次显式升级到 mechanics 时才将原记录摘要及来源保存到 migrationWarnings，原 Joint 保留不动。

新机构运行不使用该规则。未核验的旧硬锁若参与新 body/shaft，运行/生产报 `LEGACY_NAME_BASED_LOCK_UNREVIEWED` 并定位 joint/parts；用户明确确认接触或建立经过实际几何验证的固定/转动关系后再更新 warning 状态。仅改“贯穿”两个字不能改变 DOF。旧物理结果缓存必须包含 interpretationVersion，不能复用旧名称硬锁通过的报告。

确认状态必须绑定当时的 Joint 与关联板件几何及位姿摘要。若后续改孔、改姿态、改接头、删掉替代 motion joint，确认即失效，读取报告返回待核验；不能靠一条过期的 confirmed 标记永久放行。单纯诊断仍不修改原工程，相关显式编辑可在同一次事务更新确认来源。

## 10. 接入验收最小集

- 旧工程 JSON/ZIP/恢复逐字语义保留，读操作不 dirty；新 mechanics 反复保存/加载/撤销保持所有 ID、孔索引、板材与驱动。
- gear 参数应用 → 同一 Part 的 2D/3D/AI/CDR 一致，stamp 可复核；所有手改路径和 stock 改厚都无法留下假 parametric 状态。
- stage creator 与多件角色别名实际工作；后序/无效引用、locked、revision、第二驱动及最后一步错误均完整回滚。
- Part/Joint/Body/Shaft/Gear/Drive 删除、普通 duplicate、完整 mechanism duplicate 和孔排序均有引用反例；不留下悬空生产文件或原轴引用。
- 正反 seek/play/pause/reset 后 Part.position/rotation、Project.revision、历史条数和纹理资源计数保持不变；当前用户工程不被测试样件覆盖。
- bearing/slider 接入连通图后仍能转/滑；解除驱动后不会逐轮被动画强设；机架整体掉落与支撑缺失反例仍失败。
- 已支持枚举与工具目录一致，G2 未支持类型明确拒绝；所有完整周期、物理和生产结果写实际范围、条件和摘要，不沿用 G0 预览成功作通用产品交付。
