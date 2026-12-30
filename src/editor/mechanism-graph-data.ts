import type { Project } from '../core/types';

export type MechanismGraphNodeKind =
  'body' | 'shaft' | 'gear' | 'internal-gear' | 'rack' | 'cam' | 'drive' | 'relation';
export interface MechanismGraphNode {
  key: string;
  id: string;
  kind: MechanismGraphNodeKind;
  name: string;
  detail: string;
  partIds: string[];
  angularSourceIds: string[];
  bodyId?: string;
  role?: string;
  nonlinear: boolean;
}
export interface MechanismGraphEdge {
  key: string;
  id: string;
  kind: string;
  from: string;
  to: string;
  label: string;
  partIds: string[];
}
export interface MechanismGraphTreeNode {
  key: string;
  id: string;
  kind: 'mechanism' | 'body' | 'shaft' | 'part';
  name: string;
  partIds: string[];
  children: MechanismGraphTreeNode[];
}
export interface MechanismGraphData {
  projectId: string;
  revision: number;
  mechanismId: string;
  name: string;
  inputShaftId: string | null;
  nodes: MechanismGraphNode[];
  edges: MechanismGraphEdge[];
  tree: MechanismGraphTreeNode;
  partIds: string[];
  diagnostics: string[];
  sliderBindings: { id: string; rodBodyId: string; sliderBodyId: string }[];
}
export const mechanismGraphNodeKey = (kind: MechanismGraphNodeKind, id: string) => `${kind}:${id}`;
const unique = (values: string[]) => [...new Set(values)];
const labelRole: Record<string, string> = {
  frame: '机架',
  rotor: '旋转刚体',
  link: '连杆',
  slider: '滑动刚体',
};

/** A declared-reference graph. Every material leaf is an existing Part and
 * every relationship comes from explicit IDs. It is not a geometry, force or
 * production certificate; invalid draft references remain visible diagnostics. */
export function buildMechanismGraphData(project: Project, mechanismId: string): MechanismGraphData {
  const data = project.mechanics;
  const mechanism = data?.mechanisms.find((item) => item.id === mechanismId);
  if (!data || !mechanism) {
    throw new Error('请选择实际存在的机构');
  }
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const nodes: MechanismGraphNode[] = [];
  const edges: MechanismGraphEdge[] = [];
  const diagnostics: string[] = [];
  const keys = new Set<string>();
  const graph: MechanismGraphData = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    name: mechanism.name,
    inputShaftId: null,
    nodes,
    edges,
    tree: {
      key: `mechanism:${mechanismId}`,
      kind: 'mechanism',
      id: mechanismId,
      name: mechanism.name,
      partIds: [],
      children: [],
    },
    partIds: [],
    diagnostics,
    sliderBindings: [],
  };
  const chosen = <T extends { id: string }>(
    list: readonly T[] | undefined,
    ids: readonly string[] | undefined,
    label: string,
  ): T[] => {
    const result: T[] = [];
    const seen = new Set<string>();
    for (const id of ids ?? []) {
      if (seen.has(id)) {
        diagnostics.push(`${label}成员重复：${id}`);
        continue;
      }
      seen.add(id);
      const matches = (list ?? []).filter((record) => record.id === id);
      if (matches.length !== 1) {
        diagnostics.push(`${label}引用缺失或不唯一：${id}`);
        continue;
      }
      result.push(matches[0]);
    }
    return result;
  };
  const actualParts = (ids: string[]) =>
    unique(
      ids.filter((id) => {
        if (parts.has(id)) {
          return true;
        }
        diagnostics.push(`板件引用不存在：${id}`);
        return false;
      }),
    );
  const addNode = (
    kind: MechanismGraphNodeKind,
    record: { id: string; name: string },
    partIds: string[],
    detail: string,
    extra: Partial<MechanismGraphNode> = {},
  ) => {
    const key = mechanismGraphNodeKey(kind, record.id);
    if (keys.has(key)) {
      diagnostics.push(`关系图节点重复：${record.id}`);
      return key;
    }
    keys.add(key);
    nodes.push({
      key,
      id: record.id,
      kind,
      name: record.name,
      partIds: actualParts(partIds),
      detail,
      angularSourceIds: [record.id],
      nonlinear: false,
      ...extra,
    });
    return key;
  };
  const edge = (
    id: string,
    kind: string,
    from: string,
    to: string,
    label: string,
    partIds: string[] = [],
  ) => {
    if (!keys.has(from) || !keys.has(to)) {
      diagnostics.push(`${label}端点未列入实际成员：${id}`);
      return;
    }
    edges.push({
      key: `${kind}:${id}:${from}:${to}`,
      id,
      kind,
      from,
      to,
      label,
      partIds: actualParts(partIds),
    });
  };
  const bodies = chosen(data.bodies, mechanism.bodyIds, '刚体');
  const shafts = chosen(data.shafts, mechanism.shaftIds, '轴系');
  const gears = chosen(data.gears, mechanism.gearIds, '外齿轮');
  const g2 = data.g2;
  const internal = chosen(g2?.internalGears, mechanism.internalGearIds, '内齿圈');
  const racks = chosen(g2?.racks, mechanism.rackIds, '齿条');
  const cams = chosen(g2?.cams, mechanism.camIds, '凸轮');
  const bodyKey = (id: string) => mechanismGraphNodeKey('body', id);
  const shaftKey = (id: string) => mechanismGraphNodeKey('shaft', id);
  const gearKey = (id: string) => mechanismGraphNodeKey('gear', id);
  const internalKey = (id: string) => mechanismGraphNodeKey('internal-gear', id);
  const bodyById = new Map(bodies.map((body) => [body.id, body]));
  const profileParts = (shaftId: string) =>
    [...gears, ...internal, ...cams]
      .filter((profile) => profile.shaftId === shaftId)
      .map((profile) => profile.partId);
  for (const body of bodies) {
    const ownedShafts = shafts.filter((shaft) => shaft.bodyId === body.id);
    addNode(
      'body',
      body,
      body.partIds,
      `${labelRole[body.role]} · ${body.partIds.length} 片 · ${body.fixedSourceJointIds.length} 处胶接来源`,
      { role: body.role, angularSourceIds: [body.id, ...ownedShafts.map((shaft) => shaft.id)] },
    );
  }
  for (const shaft of shafts) {
    const ids = [
      ...shaft.journalPartIds,
      ...shaft.corePartIds,
      ...shaft.hubPartIds,
      ...shaft.collarPartIds,
      ...profileParts(shaft.id),
    ];
    addNode('shaft', shaft, ids, `真实板轴 · ${unique(ids).length} 片`, { bodyId: shaft.bodyId });
    edge(shaft.id, 'ownership', bodyKey(shaft.bodyId), shaftKey(shaft.id), '轴所属刚体', ids);
  }
  for (const gear of gears) {
    addNode('gear', gear, [gear.partId], `${gear.parameters.teeth} 齿 · 模数 ${gear.parameters.moduleMm}`, {
      angularSourceIds: [gear.id, ...(gear.shaftId ? [gear.shaftId] : [])],
    });
    if (gear.shaftId) {
      edge(gear.id, 'shaft-binding', shaftKey(gear.shaftId), gearKey(gear.id), '实际轴绑定', [gear.partId]);
    } else if (!g2?.fixedGearBindings.some((binding) => binding.gearId === gear.id)) {
      diagnostics.push(`外齿轮尚未绑定实际轴/固定刚体：${gear.id}`);
    }
  }
  for (const gear of internal) {
    addNode(
      'internal-gear',
      gear,
      [gear.partId],
      `${gear.parameters.teeth} 内齿 · 模数 ${gear.parameters.moduleMm}`,
      { angularSourceIds: [gear.id, ...(gear.shaftId ? [gear.shaftId] : [])] },
    );
    if (gear.shaftId) {
      edge(gear.id, 'shaft-binding', shaftKey(gear.shaftId), internalKey(gear.id), '实际轴绑定', [
        gear.partId,
      ]);
    } else if (gear.fixedBodyId) {
      edge(gear.id, 'fixed-binding', bodyKey(gear.fixedBodyId), internalKey(gear.id), '声明固定绑定', [
        gear.partId,
      ]);
    } else {
      diagnostics.push(`内齿圈尚未绑定实际轴/固定刚体：${gear.id}`);
    }
  }
  for (const rack of racks) {
    addNode('rack', rack, [rack.partId], `${rack.parameters.teeth} 齿 · 线性行程`, {
      bodyId: rack.bodyId ?? undefined,
      angularSourceIds: [],
    });
    if (rack.bodyId) {
      edge(
        rack.id,
        'body-binding',
        bodyKey(rack.bodyId),
        mechanismGraphNodeKey('rack', rack.id),
        '实际滑动刚体',
        [rack.partId],
      );
    } else {
      diagnostics.push(`齿条尚未绑定实际滑动刚体：${rack.id}`);
    }
  }
  for (const cam of cams) {
    addNode('cam', cam, [cam.partId], `凸轮 · 升程 ${cam.parameters.liftMm} mm`, {
      angularSourceIds: [cam.id, ...(cam.shaftId ? [cam.shaftId] : [])],
    });
    if (cam.shaftId) {
      edge(
        cam.id,
        'shaft-binding',
        shaftKey(cam.shaftId),
        mechanismGraphNodeKey('cam', cam.id),
        '实际轴绑定',
        [cam.partId],
      );
    } else if (cam.fixedBodyId) {
      edge(
        cam.id,
        'fixed-binding',
        bodyKey(cam.fixedBodyId),
        mechanismGraphNodeKey('cam', cam.id),
        '声明固定绑定',
        [cam.partId],
      );
    } else {
      diagnostics.push(`凸轮尚未绑定实际轴/固定刚体：${cam.id}`);
    }
  }
  const drives = chosen(data.drives, mechanism.driveIds, '输入驱动');
  if (drives.length === 1) {
    graph.inputShaftId = drives[0].shaftId;
  } else {
    diagnostics.push(drives.length ? '存在多个输入驱动，速比基准未确定' : '尚未配置输入驱动');
  }
  for (const drive of drives) {
    addNode(
      'drive',
      drive,
      shafts.find((shaft) => shaft.id === drive.shaftId)?.journalPartIds ?? [],
      `声明输入 ${Number(((drive.angularVelocityRadPerSec * 60) / (2 * Math.PI)).toFixed(3))} rpm`,
      { angularSourceIds: [drive.shaftId] },
    );
    edge(drive.id, 'drive', mechanismGraphNodeKey('drive', drive.id), shaftKey(drive.shaftId), '输入驱动');
  }
  for (const mesh of chosen(data.meshes, mechanism.meshIds, '外啮合')) {
    edge(mesh.id, 'external-mesh', gearKey(mesh.gearAId), gearKey(mesh.gearBId), '外啮合');
  }
  for (const joint of chosen(data.motionJoints, mechanism.motionJointIds, '运动副')) {
    const parts = [
      ...(bodyById.get(joint.bodyAId)?.partIds ?? []),
      ...(bodyById.get(joint.bodyBId)?.partIds ?? []),
    ];
    edge(
      joint.id,
      joint.type,
      bodyKey(joint.bodyAId),
      bodyKey(joint.bodyBId),
      joint.type === 'fixed' ? '胶接固定副' : joint.type === 'revolute' ? '转动副' : '滑动副',
      parts,
    );
    if (
      joint.type === 'fixed' &&
      (!joint.sourceJointIds.length ||
        joint.sourceJointIds.some(
          (id) => !project.joints.some((source) => source.id === id && source.type === 'glue'),
        ))
    ) {
      diagnostics.push(`固定副缺少明确胶接来源：${joint.id}`);
    }
  }
  for (const link of chosen(data.sliderCranks, mechanism.sliderCrankIds, '曲柄滑块')) {
    const key = addNode(
      'relation',
      link,
      [...(bodyById.get(link.rodBodyId)?.partIds ?? []), ...(bodyById.get(link.sliderBodyId)?.partIds ?? [])],
      '曲柄 / 连杆 / 有限滑轨',
      { angularSourceIds: [], nonlinear: true },
    );
    edge(link.id, 'slider-crank', shaftKey(link.crankShaftId), key, '曲柄输入');
    edge(link.id, 'slider-crank', key, bodyKey(link.rodBodyId), '实际连杆');
    edge(link.id, 'slider-crank', key, bodyKey(link.sliderBodyId), '实际滑块');
    graph.sliderBindings.push({ id: link.id, rodBodyId: link.rodBodyId, sliderBodyId: link.sliderBodyId });
    for (const node of nodes) {
      if (node.id === link.rodBodyId) {
        node.nonlinear = true;
      }
    }
  }
  for (const binding of chosen(g2?.fixedGearBindings, mechanism.fixedGearBindingIds, '固定外齿轮')) {
    edge(
      binding.id,
      'fixed-binding',
      bodyKey(binding.fixedBodyId),
      gearKey(binding.gearId),
      '声明固定外齿轮',
    );
  }
  for (const mesh of chosen(g2?.internalMeshes, mechanism.internalMeshIds, '内啮合')) {
    edge(mesh.id, 'internal-mesh', gearKey(mesh.pinionGearId), internalKey(mesh.internalGearId), '内啮合');
  }
  for (const mesh of chosen(g2?.rackMeshes, mechanism.rackMeshIds, '齿条啮合')) {
    edge(
      mesh.id,
      'rack-mesh',
      gearKey(mesh.pinionGearId),
      mechanismGraphNodeKey('rack', mesh.rackId),
      '齿条啮合',
    );
  }
  for (const planet of chosen(g2?.planetaries, mechanism.planetaryIds, '行星轮架')) {
    const key = addNode(
      'relation',
      planet,
      bodyById.get(planet.carrierBodyId)?.partIds ?? [],
      `行星关系 · ${planet.planets.length} 行星 · 固定${{ sun: '太阳轮', ring: '齿圈', carrier: '轮架' }[planet.fixedMember]}`,
      { angularSourceIds: [] },
    );
    edge(planet.id, 'planetary', gearKey(planet.sunGearId), key, '太阳轮');
    edge(planet.id, 'planetary', internalKey(planet.ringGearId), key, '内齿圈');
    edge(planet.id, 'planetary', bodyKey(planet.carrierBodyId), key, '实际轮架');
    for (const item of planet.planets) {
      edge(planet.id, 'planetary', key, gearKey(item.gearId), '行星轮', [item.carrierSupportPartId]);
      edge(planet.id, 'carrier-pin', bodyKey(planet.carrierBodyId), shaftKey(item.shaftId), '实际轮架销/孔', [
        item.carrierSupportPartId,
      ]);
    }
  }
  for (const follower of chosen(g2?.camFollowers, mechanism.camFollowerIds, '凸轮从动')) {
    const key = addNode(
      'relation',
      follower,
      [...(bodyById.get(follower.followerBodyId)?.partIds ?? []), ...follower.rollerPartIds],
      `滚轮 ${follower.rollerSpin === 'free' ? '自由自转未解' : '理想无滑动'} · ${follower.closure.type === 'gravity' ? '重力回程' : follower.closure.type === 'closed-track' ? '实际闭槽声明' : '回程待配置'}`,
      { angularSourceIds: [], nonlinear: true },
    );
    edge(follower.id, 'cam-follower', mechanismGraphNodeKey('cam', follower.camId), key, '实际凸轮');
    edge(follower.id, 'cam-follower', key, bodyKey(follower.followerBodyId), '实际从动架');
    edge(follower.id, 'cam-follower', key, bodyKey(follower.rollerBodyId), '实际滚轮');
    for (const node of nodes) {
      if (node.id === follower.rollerBodyId) {
        node.nonlinear = true;
      }
    }
    if (follower.rollerSpin === 'free') {
      diagnostics.push(`滚轮自由自转尚未求解：${follower.id}`);
    }
  }
  for (const four of chosen(g2?.fourBars, mechanism.fourBarIds, '四杆')) {
    const key = addNode(
      'relation',
      four,
      bodyById.get(four.couplerBodyId)?.partIds ?? [],
      `四杆 · ${four.groundLengthMm}/${four.inputLengthMm}/${four.couplerLengthMm}/${four.outputLengthMm} mm · ${four.branch === 'positive' ? '正' : '负'}支路`,
      { angularSourceIds: [], nonlinear: true },
    );
    edge(four.id, 'four-bar', shaftKey(four.inputShaftId), key, '实际输入杆');
    edge(four.id, 'four-bar', key, bodyKey(four.couplerBodyId), '实际连杆');
    edge(four.id, 'four-bar', key, shaftKey(four.outputShaftId), '实际输出杆');
    edge(four.id, 'four-bar', bodyKey(four.frameBodyId), key, '真实地杆');
    for (const node of nodes) {
      if (
        node.id === four.couplerBodyId ||
        node.id === four.outputShaftId ||
        node.id === shafts.find((shaft) => shaft.id === four.outputShaftId)?.bodyId
      ) {
        node.nonlinear = true;
      }
    }
  }
  for (const node of nodes) {
    if (
      node.kind === 'shaft' &&
      node.bodyId &&
      nodes.some((body) => body.kind === 'body' && body.id === node.bodyId && body.nonlinear)
    ) {
      node.nonlinear = true;
    }
  }
  const nonlinearShafts = new Set(
    nodes.filter((node) => node.kind === 'shaft' && node.nonlinear).map((node) => node.id),
  );
  for (const node of nodes) {
    if (node.angularSourceIds.some((id) => nonlinearShafts.has(id))) {
      node.nonlinear = true;
    }
  }
  graph.partIds = actualParts([
    ...bodies.flatMap((body) => body.partIds),
    ...nodes.flatMap((node) => node.partIds),
  ]);
  graph.tree.partIds = [...graph.partIds];
  const partLeaf = (id: string): MechanismGraphTreeNode => {
    const part = parts.get(id)!;
    return {
      key: `part:${id}`,
      id,
      kind: 'part',
      name: part.code + ' ' + part.name,
      partIds: [id],
      children: [],
    };
  };
  for (const body of bodies) {
    const tree: MechanismGraphTreeNode = {
      key: bodyKey(body.id),
      id: body.id,
      kind: 'body',
      name: body.name,
      partIds: actualParts(body.partIds),
      children: [],
    };
    const shown = new Set<string>();
    for (const shaft of shafts.filter((shaft) => shaft.bodyId === body.id)) {
      const node = nodes.find((node) => node.key === shaftKey(shaft.id))!;
      const ids = node.partIds.filter((id) => body.partIds.includes(id) && !shown.has(id));
      ids.forEach((id) => shown.add(id));
      tree.children.push({
        key: node.key,
        id: shaft.id,
        kind: 'shaft',
        name: shaft.name,
        partIds: node.partIds,
        children: ids.map(partLeaf),
      });
    }
    for (const id of actualParts(body.partIds)) {
      if (!shown.has(id)) {
        tree.children.push(partLeaf(id));
      }
    }
    graph.tree.children.push(tree);
  }
  for (const id of graph.partIds) {
    const owners = bodies.filter((body) => body.partIds.includes(id));
    if (owners.length > 1) {
      diagnostics.push(`实际板件被多个刚体声明：${id}`);
    } else if (!owners.length) {
      const part = parts.get(id)!;
      diagnostics.push(`实际材料尚未分配到所选刚体：${id}`);
      graph.tree.children.push({
        key: `part:${id}`,
        id,
        kind: 'part',
        name: part.code + ' ' + part.name + '（未分配刚体）',
        partIds: [id],
        children: [],
      });
    }
  }
  return graph;
}
