import * as THREE from 'three';
import { EditorEngine } from '../core/engine';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { cloneData as clone } from '../core/clone-data';
import { localToWorld, partQuaternion } from '../core/geometry';
import { G2_COLLECTIONS } from '../mechanics/g2-model';
import { geometryDigest } from '../mechanics/generation-stamp';
import { generateBoardMechanismModule } from '../mechanics/board-modules';
import { getStockManufacturing } from '../manufacturing/stocks';
import { inspectAssemblyPaths, type AssemblyPaths } from '../manufacturing/assembly-paths';
import { sweepSolidPair } from '../manufacturing/solid-inspection';
import { internalProject, rackProject, planetaryProject, camProject, fourBarProject } from './g2-prototypes';
import { addG2CommonFoundation } from './g2-foundation';
import { yieldForPaint } from '../render/frame-yield';

export type G2DemoKind = 'internal' | 'rack' | 'planetary' | 'fourbar' | 'cam';
type Args = Record<string, any>;
type StageCommand = { name: string; args: Args; as?: string };
export interface G2DemoDocumentation {
  kind: G2DemoKind;
  projectId: string;
  mechanismId: string;
  sourceRevision: number;
  physicalEvidence: 'not-tested';
  softwareScope: string;
  operatingConditions: string[];
  calibration: string[];
  partCount: number;
  stockIds: string[];
  glueFaces: {
    jointId: string;
    partA: string;
    codeA: string;
    faceA: Vec3;
    partB: string;
    codeB: string;
    faceB: Vec3;
  }[];
}
export interface G2DemoResult {
  projectId: string;
  mechanismId: string;
  partCount: number;
  stageCount: number;
  sourceIds: Record<string, string>;
  assembly: AssemblyPaths;
  documentation: G2DemoDocumentation;
}
const factories = {
  internal: internalProject,
  rack: rackProject,
  planetary: planetaryProject,
  fourbar: fourBarProject,
  cam: camProject,
};
const names: Record<G2DemoKind, string> = {
  internal: '全板件内齿传动样件',
  rack: '全板件齿条传动样件',
  planetary: '全板件行星传动样件',
  fourbar: '全板件四杆样件',
  cam: '全板件凸轮从动样件',
};
const entityKind: Record<string, string> = {
  bodies: 'body',
  shafts: 'shaft',
  motionJoints: 'motion_joint',
  drives: 'drive',
  gears: 'gear',
  meshes: 'gear_mesh',
  internalGears: 'internal_gear',
  racks: 'rack',
  cams: 'cam',
  fixedGearBindings: 'fixed_gear_binding',
  internalMeshes: 'internal_mesh',
  rackMeshes: 'rack_mesh',
  planetaries: 'planetary',
  camFollowers: 'cam_follower',
  fourBars: 'four_bar',
};
const command = (kind: string, args: Args, as?: string): StageCommand => ({
  name: `kap_${kind}`,
  args,
  ...(as ? { as } : {}),
});
const active = new WeakSet<EditorEngine>();

export async function getG2DesignPrototype(kind: G2DemoKind): Promise<Project> {
  const project = await factories[kind]();
  if (kind === 'internal' || kind === 'rack') {
    addG2CommonFoundation(project, kind);
  }
  return project;
}

/** Reverse-removal proof produces a forward, one-Part-per-step assembly.
 * Every candidate is checked with the same real continuous sweep as production;
 * tolerances are not widened and locked final parts remain actual obstacles. */
export function planG2Assembly(
  project: Project,
  progress: (message: string) => void = () => {},
): { partId: string; direction: Vec3 }[] {
  const vertices = new Map(
    project.parts.map((part) => [
      part.id,
      part.outline.flatMap(([x, y]) =>
        [-part.thickness / 2, part.thickness / 2].map((z) => localToWorld(part, [x, y, z])),
      ),
    ]),
  );
  const role = new Map(
    project.mechanics!.bodies.flatMap((body) => body.partIds.map((id) => [id, body.role] as const)),
  );
  const rank = (part: Part) => {
    const points = vertices.get(part.id)!;
    const ys = points.map((point) => point[1]);
    if (Math.abs(Math.min(...ys)) < 1e-8 && Math.max(...ys) - Math.min(...ys) <= part.thickness + 1e-8) {
      return 4;
    }
    return role.get(part.id) === 'rotor'
      ? 0
      : role.get(part.id) === 'link'
        ? 1
        : role.get(part.id) === 'slider'
          ? 2
          : 3;
  };
  // Try removing movable stacks first and the true ground board last, so the
  // forward instructions begin with the common support whenever geometry permits.
  const directions: Vec3[] = [
    [0, 0, 1],
    [0, 0, -1],
    [0, 1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [-1, 0, 0],
  ];
  const remaining = [...project.parts].sort((a, b) => rank(a) - rank(b));
  const removed: { partId: string; direction: Vec3 }[] = [];
  while (remaining.length) {
    let found = false;
    for (const part of remaining) {
      for (const direction of directions) {
        const dot = (p: Vec3) => p.reduce((sum, value, index) => sum + value * direction[index], 0);
        const outside = Math.max(...project.parts.flatMap((p) => vertices.get(p.id)!.map(dot)));
        const inside = Math.min(...vertices.get(part.id)!.map(dot));
        const distance = Math.max(60, outside - inside + Math.max(3, part.thickness));
        const offset = direction.map((value) => value * distance) as Vec3;
        const blocked = remaining.some(
          (obstacle) => obstacle.id !== part.id && sweepSolidPair(part, obstacle, offset).intersects,
        );
        if (!blocked) {
          removed.push({ partId: part.id, direction });
          remaining.splice(remaining.indexOf(part), 1);
          found = true;
          progress(`连续装配路径已反推 ${removed.length}/${project.parts.length} 片`);
          break;
        }
      }
      if (found) {
        break;
      }
    }
    if (!found) {
      throw new EditorError(
        'G2_ASSEMBLY_PATH_UNRESOLVED',
        '当前材料次序/形状没有可证明的轴向直线装入路径，须实际调整构造或装配顺序',
        { remainingPartIds: remaining.map((part) => part.id), checkedRemovalCount: removed.length },
      );
    }
  }
  return removed.reverse();
}

export function g2DemoDocumentation(
  project: Project,
  mechanismId: string,
  kind: G2DemoKind,
): G2DemoDocumentation {
  const byId = new Map(project.parts.map((part) => [part.id, part]));
  return {
    kind,
    projectId: project.id,
    mechanismId,
    sourceRevision: project.revision,
    partCount: project.parts.length,
    stockIds: [...new Set(project.parts.map((part) => part.stockId).filter((id): id is string => !!id))],
    physicalEvidence: 'not-tested',
    softwareScope:
      '真实板件、参数关联、装配直线路径、有限工作域/完整周期与软件刀线证据分别检查；不代表自由机架、载荷、摩擦或木料/胶水实物验收。',
    operatingConditions: [
      '公共底板、孔座和导轨支撑均列入实际BOM；机架落地、抗倾覆与受载仍需要专用物理验证。',
      '输入参考60rpm；实际手摇转速、输入力矩与回程力尚未实测。',
      ...(kind === 'rack' ? ['齿条仅在真实20mm工作域内运行，不能循环越过限位。'] : []),
      ...(kind === 'cam'
        ? ['凸轮滚轮采用理想无滑动；整片滚轮姿态不一定随一个凸轮周期复位，重力回程须独立验证。']
        : []),
      '均匀密度700kg/m³若用于软件质量计算仅为声明假设，不从木板名称推断实测密度。',
    ],
    calibration: [
      '先试切同板材轴孔、圆片、环片与齿侧隙标定片，记录实测板厚及叠片累计误差。',
      '0.12mm激光刀缝是初始名义设置；按本机试切修正，设计轮廓保持名义尺寸，生产只补偿一次。',
      '轴孔单边0.2mm为设计起点；两端孔同轴、挡圈实际间隙与胶面固化后再次核对。',
      '转动孔、滑动表面及齿面不涂胶；仅在逐项列出的真实材料贴合位置胶合。',
      '正反全工作域试摇后记录卡点、偏摆、木料摩擦与耐久；软件图片/视频不能替代实物证据。',
    ],
    glueFaces: project.joints
      .filter((joint) => joint.type === 'glue')
      .map((joint) => ({
        jointId: joint.id,
        partA: joint.partA,
        codeA: byId.get(joint.partA)!.code,
        faceA: clone(joint.anchorA),
        partB: joint.partB,
        codeB: byId.get(joint.partB)!.code,
        faceB: clone(joint.anchorB),
      })),
  };
}

/** Actual staged construction. A prototype is a design recipe source, never an
 * imported complete project or a substitute for real registered handlers. */
export async function createG2MechanismDemo(
  engine: EditorEngine,
  kind: G2DemoKind,
  progress: (message: string) => void = () => {},
): Promise<G2DemoResult> {
  if (active.has(engine)) {
    throw new EditorError('G2_DEMO_BUSY', '正在建立另一套样件，请等待当前分阶段建模完成');
  }
  active.add(engine);
  try {
    const originalActiveProjectId = engine.state.activeProjectId;
    const source = await getG2DesignPrototype(kind);
    if (engine.state.activeProjectId !== originalActiveProjectId) {
      throw new EditorError('G2_DEMO_PROJECT_SWITCHED', '准备样件期间工程已切换，未建立新样件');
    }
    const made = await engine.execute('kap_project_create', { name: names[kind] });
    const projectId = made.id;
    const ids = new Map<string, string>();
    let stageCount = 0;
    const current = () => engine.getProject(projectId);
    const stage = async (label: string, commands: StageCommand[]) => {
      const replies: Args[] = [];
      for (let offset = 0; offset < commands.length; offset += 50) {
        if (engine.state.activeProjectId !== projectId) {
          throw new EditorError(
            'G2_DEMO_PROJECT_SWITCHED',
            '建模期间工程被切换，已停止后续阶段并保留实际完成的片件',
          );
        }
        const suffix =
          commands.length > 50 ? `（${Math.floor(offset / 50) + 1}/${Math.ceil(commands.length / 50)}）` : '';
        progress(label + suffix);
        const result = await engine.execute('kap_edit_stage', {
          projectId,
          expectedRevision: current().revision,
          label: `${String(++stageCount).padStart(2, '0')} · ${label}${suffix}`,
          commands: commands.slice(offset, offset + 50),
        });
        const batch = commands.slice(offset, offset + 50);
        const entries = result.results as Args[];
        for (const [index, entry] of entries.entries()) {
          if (batch[index].as && result.idMap[batch[index].as!] !== entry.id) {
            throw new EditorError('G2_DEMO_OUTPUT_ALIAS_MISMATCH', '实际注册的命名输出与阶段回执不一致');
          }
        }
        replies.push(...entries);
        await yieldForPaint();
      }
      return replies;
    };
    const map = (id: string) => {
      const actual = ids.get(id);
      if (!actual) {
        throw new EditorError('G2_DEMO_REFERENCE_NOT_READY', '前序实际创建输出尚不存在', { sourceId: id });
      }
      return actual;
    };
    const remap = (value: any, key = ''): any => {
      if (Array.isArray(value)) {
        return value.map((item) => remap(item, key));
      }
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, remap(item, field)]));
      }
      if (typeof value === 'string' && (/Ids?$/.test(key) || ['partA', 'partB'].includes(key))) {
        return map(value);
      }
      return value;
    };
    const fields = (record: Args, omit: string[] = ['id']) =>
      remap(Object.fromEntries(Object.entries(record).filter(([key]) => !omit.includes(key))));
    const foundation = await stage('实际板材与设计外观', [
      ...source.stocks!.map((stock, index) =>
        command('stock_create', { name: stock.name, manufacturing: stock.manufacturing }, `stock${index}`),
      ),
      ...source.materials
        .map((material, index) =>
          command('material_create', { ...clone(material), id: undefined }, `material${index}`),
        )
        .map((entry) => {
          delete entry.args.id;
          return entry;
        }),
    ]);
    source.stocks!.forEach((stock, index) => ids.set(stock.id, foundation[index].id));
    source.materials.forEach((material, index) =>
      ids.set(material.id, foundation[source.stocks!.length + index].id),
    );
    await stage('名义毫米设计设置', [command('settings_update', { changes: source.settings })]);
    const m = source.mechanics!;
    const g = m.g2!;
    const profileRecords = [...m.gears, ...g.internalGears, ...g.racks, ...g.cams];
    const parameterParts = new Set(profileRecords.map((record) => record.partId));
    const generatedParts = new Set(m.generatedModules.flatMap((module) => module.partIds));
    const generatedJoints = new Set(m.generatedModules.flatMap((module) => module.sourceJointIds));
    for (const module of m.generatedModules) {
      const ref = source.parts.find((part) => part.id === module.referencePartId)!;
      const stock = getStockManufacturing(source, module.recipe.stockId);
      const canonical = generateBoardMechanismModule(
        {
          prefix: 'g2-canonical',
          center: [0, 0, 0],
          materialId: ref.materialId,
          stockId: module.recipe.stockId,
          thicknessMm: ref.thickness,
          minimumBridgeMm: stock.minBridge,
        },
        module.recipe,
      );
      const index = module.partIds.indexOf(module.referencePartId);
      const canonicalRef = canonical.parts[index];
      const q = partQuaternion(ref).multiply(partQuaternion(canonicalRef).invert());
      const centre = new THREE.Vector3(...ref.position)
        .sub(new THREE.Vector3(...canonicalRef.position).applyQuaternion(q))
        .toArray();
      const e = new THREE.Euler().setFromQuaternion(q);
      const reply = (
        await stage('参数导轨真实片件与胶接', [
          command(
            'board_mechanism_module_create',
            {
              name: module.name,
              recipe: remap(module.recipe),
              materialId: map(ref.materialId),
              moduleId: null,
              position: centre,
              rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg),
              createBodies: false,
            },
            'module',
          ),
        ])
      )[0];
      ids.set(module.id, reply.id);
      const actual = current().mechanics!.generatedModules.find((item) => item.id === reply.id)!;
      if (
        actual.partIds.length !== module.partIds.length ||
        actual.sourceJointIds.length !== module.sourceJointIds.length
      ) {
        throw new Error('参数导轨逐件输出与真源不一致');
      }
      module.partIds.forEach((id, index) => ids.set(id, actual.partIds[index]));
      module.sourceJointIds.forEach((id, index) => ids.set(id, actual.sourceJointIds[index]));
    }
    for (const role of ['frame', 'rotor', 'slider', 'link'] as const) {
      const members = new Set(m.bodies.filter((body) => body.role === role).flatMap((body) => body.partIds));
      const parts = source.parts.filter(
        (part) => members.has(part.id) && !parameterParts.has(part.id) && !generatedParts.has(part.id),
      );
      const replies = await stage(
        `${role === 'frame' ? '孔座与机架' : role === 'rotor' ? '叠片轴、轮毂与挡圈' : role === 'slider' ? '滑块、销与承托' : '连杆'}真实刀模`,
        parts.map((part, index) =>
          command(
            'part_create',
            {
              ...fields(part, ['id', 'code']),
              shape: 'polygon',
              notes: `${part.notes}；设计真源 ${part.code}；只有实际材料贴合位置允许胶接。`,
            },
            `part${index}`,
          ),
        ),
      );
      parts.forEach((part, index) => ids.set(part.id, replies[index].id));
    }
    const profiles = await stage(
      '参数齿形、齿条与凸轮真实板件',
      profileRecords.map((record, index) => {
        const part = source.parts.find((part) => part.id === record.partId)!;
        const kind =
          record.type === 'external-spur'
            ? 'gear'
            : record.type === 'internal-spur'
              ? 'internal_gear'
              : record.type === 'rack'
                ? 'rack'
                : 'cam';
        return command(
          `${kind}_create`,
          {
            name: record.name,
            parameters: record.parameters,
            stockId: map(part.stockId!),
            materialId: map(part.materialId),
            position: part.position,
            rotation: part.rotation,
            ...('phaseRad' in record ? { phaseRad: record.phaseRad } : {}),
          },
          `profile${index}`,
        );
      }),
    );
    profileRecords.forEach((record, index) => {
      ids.set(record.id, profiles[index].id);
      ids.set(record.partId, profiles[index].outputRefs.partId);
    });
    const bonds = source.joints.filter((joint) => !generatedJoints.has(joint.id));
    const bondReplies = await stage(
      '逐处明确真实胶面',
      bonds.map((joint, index) => command('joint_create', fields(joint), `bond${index}`)),
    );
    bonds.forEach((joint, index) => ids.set(joint.id, bondReplies[index].id));
    const bodies = await stage(
      '有真实胶接证据的刚体',
      m.bodies.map((body, index) => command('body_create', fields(body), `body${index}`)),
    );
    m.bodies.forEach((body, index) => ids.set(body.id, bodies[index].id));
    const shafts = await stage(
      '真实轴线与叠片成员',
      m.shafts.map((shaft, index) => command('shaft_create', fields(shaft), `shaft${index}`)),
    );
    m.shafts.forEach((shaft, index) => ids.set(shaft.id, shafts[index].id));
    const joints = await stage(
      '真实承轴孔、止推与滑轨自由度',
      m.motionJoints.map((joint, index) => command('motion_joint_create', fields(joint), `joint${index}`)),
    );
    m.motionJoints.forEach((joint, index) => ids.set(joint.id, joints[index].id));
    await stage(
      '参数板件绑定实际轴或刚体',
      profileRecords.map((record) => {
        const kind =
          record.type === 'external-spur'
            ? 'gear'
            : record.type === 'internal-spur'
              ? 'internal_gear'
              : record.type === 'rack'
                ? 'rack'
                : 'cam';
        const key =
          kind === 'gear'
            ? 'gearId'
            : kind === 'internal_gear'
              ? 'internalGearId'
              : kind === 'rack'
                ? 'rackId'
                : 'camId';
        return command(`${kind}_update`, {
          [key]: map(record.id),
          changes: remap(
            record.type === 'rack'
              ? { bodyId: record.bodyId, prismaticJointId: record.prismaticJointId }
              : record.type === 'external-spur'
                ? { shaftId: record.shaftId, phaseRad: record.phaseRad }
                : { shaftId: record.shaftId, fixedBodyId: record.fixedBodyId, phaseRad: record.phaseRad },
          ),
        });
      }),
    );
    for (const collection of [
      'meshes',
      ...G2_COLLECTIONS.filter((key) => !['internalGears', 'racks', 'cams'].includes(key)),
      'drives',
    ] as const) {
      const list =
        collection === 'meshes'
          ? m.meshes
          : collection === 'drives'
            ? m.drives
            : (g[collection as keyof typeof g] as Args[] | undefined);
      if (!list?.length) {
        continue;
      }
      const replies = await stage(
        '真实传动关系与唯一输入',
        list.map((record, index) =>
          command(`${entityKind[collection]}_create`, fields(record), `relation${index}`),
        ),
      );
      list.forEach((record, index) => ids.set(record.id, replies[index].id));
    }
    const mechanisms = await stage('完整实际机构成员', [
      command('mechanism_create', fields(m.mechanisms[0]), 'mechanism'),
    ]);
    const mechanismId = mechanisms[0].id;
    ids.set(m.mechanisms[0].id, mechanismId);
    const built = current();
    for (const original of source.parts) {
      if (
        (await geometryDigest(original)) !==
        (await geometryDigest(built.parts.find((part) => part.id === map(original.id))!))
      ) {
        throw new EditorError('G2_DEMO_SOURCE_GEOMETRY_CHANGED', '分阶段创建的实际刀模与原设计材料不一致', {
          sourcePartId: original.id,
          partId: map(original.id),
        });
      }
    }
    const order = planG2Assembly(built, progress);
    const byId = new Map(built.parts.map((part) => [part.id, part]));
    await stage(
      '每片一次的真实装入次序',
      order.map((entry, index) => {
        const part = byId.get(entry.partId)!;
        const glue = built.joints.filter(
          (joint) => joint.type === 'glue' && (joint.partA === part.id || joint.partB === part.id),
        );
        const notes = glue
          .map(
            (joint) =>
              `与${byId.get(joint.partA === part.id ? joint.partB : joint.partA)!.code}按标定胶面贴合`,
          )
          .join('；');
        return command(
          'step_create',
          {
            name: `${String(index + 1).padStart(2, '0')} · ${part.code} ${part.name}`,
            partIds: [part.id],
            direction: entry.direction,
            distance: 60,
            duration: 1.2,
            notes: `逐片沿已证明的直线路径装入。${notes || '此片保留真实转动/滑动接触，不与运动面胶合'}；孔槽和运动面不涂胶，胶接固化后再试摇。`,
            cameraId: null,
          },
          `step${index}`,
        );
      }),
    );
    const project = current();
    const assembly = inspectAssemblyPaths(project);
    if (assembly.status !== 'passed') {
      throw new EditorError('G2_DEMO_ASSEMBLY_UNVERIFIED', '已保留实际样件，但装配路径尚未完整通过', {
        projectId,
        mechanismId,
        diagnostics: assembly.diagnostics,
      });
    }
    progress('真实板件与连续装配路径资料已建立，运动/受载/生产门禁需独立核验');
    return {
      projectId,
      mechanismId,
      partCount: project.parts.length,
      stageCount,
      sourceIds: Object.fromEntries(ids),
      assembly,
      documentation: g2DemoDocumentation(project, mechanismId, kind),
    };
  } finally {
    active.delete(engine);
  }
}
export const createInternalGearDemo = (engine: EditorEngine, progress?: (message: string) => void) =>
  createG2MechanismDemo(engine, 'internal', progress);
export const createRackPinionDemo = (engine: EditorEngine, progress?: (message: string) => void) =>
  createG2MechanismDemo(engine, 'rack', progress);
export const createPlanetaryDemo = (engine: EditorEngine, progress?: (message: string) => void) =>
  createG2MechanismDemo(engine, 'planetary', progress);
export const createFourBarDemo = (engine: EditorEngine, progress?: (message: string) => void) =>
  createG2MechanismDemo(engine, 'fourbar', progress);
export const createCamFollowerDemo = (engine: EditorEngine, progress?: (message: string) => void) =>
  createG2MechanismDemo(engine, 'cam', progress);
